import { ASK_TOPICS, type AskAnswer, type AskPlace, type AskStep, type AskTopic, type Finding, type Understood } from "@/lib/ask/types";
import { districtContaining } from "@/lib/db/repo/boundaries";
import { slugify } from "@/lib/domain/scorecards";
import { TtlCache } from "@/lib/server/explore/cache";
import { findPlace, gazetteer, toPlace } from "./gazetteer";
import { modelConfigured, readWithModel } from "./model";
import { runTool, whereWords } from "./tools";
import { checkPeriod, periodIn, pointIn, topicsIn } from "./understand";

/**
 * Ask GhanaWatch: read the question, look the answer up with fixed tools, check it, and say it plainly.
 *
 *   1. Read      the place, subjects and period, by the language model if one is configured and by the
 *                built-in rules otherwise; the rules also check the model (a place it names must be in the
 *                gazetteer, a period must lie inside the record).
 *   2. Look up   one tool per subject, each reading GhanaWatch's own record for that place and period.
 *   3. Check     a subject that does not apply to the place is dropped from the answer and said so; a
 *                subject with nothing on record is reported as nothing, not left out.
 *   4. Answer    the findings' own sentences, in order of what was found. No sentence is written by a
 *                language model, so no figure can be invented.
 *
 * Every step is returned with the answer so a reader can see how it was reached.
 */
const answers = new TtlCache<AskAnswer>(300, 10 * 60_000);

/** With no subject named: the subjects worth a line for any place, and the ones that need a district or a spot. */
const OVERVIEW: AskTopic[] = ["mining", "forest", "tracks", "rivers", "fires", "floods", "air", "heat", "reservoirs", "coast"];
const FOUND_FIRST = (a: Finding, b: Finding) => (a.status === "found" ? 0 : 1) - (b.status === "found" ? 0 : 1);

async function withDistrict(p: AskPlace): Promise<AskPlace> {
  if (p.kind === "country" || p.kind === "region" || p.kind === "district") return p;
  const d = await districtContaining(p.lon, p.lat).catch(() => null);
  return d ? { ...p, districtId: d.id, districtName: d.name, districtSlug: slugify(d.name) } : p;
}

export async function understand(question: string, now: Date): Promise<{ understood: Understood | null; steps: AskStep[] }> {
  const steps: AskStep[] = [];
  const g = await gazetteer();
  const read = await readWithModel(question, now);
  let by: Understood["by"] = "rules";
  let period = periodIn(question, now);
  let found = findPlace(question, g);
  let topics = topicsIn(question, found && !found.corrected ? found.matched : "");
  if (read) {
    // The model's place counts only if the gazetteer knows it; its subjects are added to the rules' own.
    const viaModel = read.place ? findPlace(read.place, g) : null;
    if (viaModel && !found) found = viaModel;
    if (read.topics.length || viaModel) by = "model";
    topics = ASK_TOPICS.filter((t) => topics.includes(t) || read.topics.includes(t));
    if (!period.stated && read.from) period = { from: read.from, to: read.to ?? period.to, label: `from ${read.from} to ${read.to ?? period.to}`, stated: true };
  }
  period = checkPeriod(period, now);
  const pt = pointIn(question);
  let place: AskPlace;
  let alternatives: Understood["alternatives"] = [];
  if (pt) {
    place = { kind: "point", name: `${pt.lat.toFixed(3)}, ${pt.lon.toFixed(3)}`, lat: pt.lat, lon: pt.lon, radiusKm: 5 };
  } else if (found) {
    place = toPlace(found.entries[0]);
    alternatives = found.entries.slice(1, 5).map((e) => ({ name: e.name, kind: e.kind, lat: e.lat, lon: e.lon }));
    if (found.corrected) steps.push({ what: "Spelling", detail: `Read "${found.matched}" as ${place.name}.` });
  } else {
    place = { kind: "country", name: "Ghana", lat: 7.95, lon: -1.03 };
  }
  place = await withDistrict(place);
  const overview = topics.length === 0;
  const kindWords: Record<AskPlace["kind"], string> = { country: "the whole country", region: "a region", district: "a district", reserve: "a protected area", town: "a town or village", river: "a river", point: "a point on the map" };
  steps.unshift({
    what: "Read the question",
    detail: `${by === "model" ? "A language model read the question and the built-in rules checked it" : modelConfigured() ? "The language model did not answer in time, so the built-in rules read the question" : "The built-in rules read the question"}. Place: ${place.name} (${kindWords[place.kind]}${place.districtName ? ` in ${place.districtName}` : ""}). Period: ${period.label} (${period.from} to ${period.to}). Subjects: ${overview ? "none named, so all were looked up" : topics.join(", ")}.`,
  });
  return { understood: { place, period, topics: overview ? OVERVIEW : topics, overview, by, alternatives }, steps };
}

export function compose(u: Understood, findings: Finding[]): string {
  const found = findings.filter((f) => f.status === "found");
  const none = findings.filter((f) => f.status === "none");
  if (u.overview) {
    if (!found.length) return `GhanaWatch's record shows nothing of note ${whereWords(u.place)} ${u.period.label}.`;
    // The two most telling findings in full; the rest are named and set out below.
    const rest = found.slice(2).map((f) => f.title.toLowerCase());
    return `${found.slice(0, 2).map((f) => f.text).join(" ")}${rest.length ? ` Also on record below: ${rest.join(", ")}.` : ""}`;
  }
  const parts = [...found.map((f) => f.text), ...none.map((f) => f.text), ...findings.filter((f) => f.status === "na").map((f) => f.text)];
  return parts.join(" ");
}

export async function answerQuestion(questionIn: string, now = new Date()): Promise<AskAnswer> {
  const question = questionIn.replace(/\s+/g, " ").trim().slice(0, 300);
  return answers.get(question.toLowerCase(), async () => {
    const { understood, steps } = await understand(question, now);
    if (!understood) return { question, understood: null, answer: "", findings: [], steps, hint: "Name a town, district, region, forest reserve or river in Ghana." };
    const results = await Promise.all(
      understood.topics.map((t) =>
        runTool(t, understood.place, understood.period, question).catch((e: unknown): Finding => ({ topic: t, title: t, status: "na", text: "", figures: [], items: [], links: [], source: `could not be read: ${e instanceof Error ? e.message : String(e)}` })),
      ),
    );
    for (const f of results) {
      steps.push({
        what: `Looked up: ${f.title.toLowerCase()}`,
        detail: f.text ? `${f.status === "found" ? "Found" : f.status === "none" ? "Nothing on record" : "Does not apply here"}. Source: ${f.source}.` : `This could not be read just now (${f.source}).`,
      });
    }
    // In an overview, a subject with nothing to say is left out of the answer (it stays in the steps).
    const shown = results.filter((f) => f.text && (understood.overview ? f.status === "found" : true)).sort(FOUND_FIRST);
    steps.push({ what: "Checked", detail: `Every figure above was read from GhanaWatch's record by a fixed tool for ${understood.place.name}, ${understood.period.from} to ${understood.period.to}. No figure was written by a language model.` });
    const hint = understood.place.kind === "country" && !/\b(ghana|country|national|nationwide)\b/i.test(question) ? "No place was recognised in the question, so this covers the whole country. Name a town, district, region, forest reserve or river to narrow it." : null;
    return { question, understood, answer: compose(understood, shown), findings: shown, steps, hint };
  });
}
