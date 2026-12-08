import { ASK_TOPICS, type AskPeriod, type AskTopic } from "@/lib/ask/types";
import { norm } from "./gazetteer";

/**
 * The rules that read a question: which subjects it is about and which period. They need no language
 * model, so Ask GhanaWatch works on any server; when a model is configured it reads the question first and
 * these rules check what it returned. (Pure.)
 */
const TOPIC_WORDS: Record<AskTopic, RegExp> = {
  mining: /\b(galamsey|mining|mine|mines|miners|pit|pits|gold|excavat\w*|digging|dig|dredg\w*|chanfan\w*)\b/,
  forest: /\b(forest\w*|deforest\w*|trees?|logging|logged|chainsaw|cocoa|clear(ed|ing)|vegetation|bush)\b/,
  tracks: /\b(tracks?|roads?|paths?|access)\b/,
  fires: /\b(fires?|burn\w*|bushfire\w*|smoke)\b/,
  floods: /\b(flood\w*|rain\w*|overflow\w*|spill\w*)\b/,
  rivers: /\b(rivers?|water|muddy|turbid\w*|pollut\w*|stream\w*)\b/,
  air: /\b(air|dust|harmattan|pollution|smog|pm2\s?5|aqi|breath\w*)\b/,
  heat: /\b(heat|hot|temperature|heatwave|warm)\b/,
  reservoirs: /\b(dams?|reservoirs?|akosombo|volta lake|lake volta|weija|bui|kpong|barekese|owabi|bosomtwe|lake)\b/,
  coast: /\b(coast\w*|sea|erosion|eroding|beach\w*|shore\w*|tidal|waves?)\b/,
  change: /\b(chang\w*|over time|over the years|before and after|history|used to|years ago|timelapse|time machine|compare\w*)\b/,
};

/** The subjects a question names. `placeWords` (the words that named the place) are left out, so "Atewa forest" or "Volta Region" do not count as asking about forest or dams. */
export function topicsIn(question: string, placeWords = ""): AskTopic[] {
  const q = placeWords ? ` ${norm(question)} `.replace(` ${placeWords} `, " ") : norm(question);
  return ASK_TOPICS.filter((t) => TOPIC_WORDS[t].test(q));
}

const DAY = 86_400_000;
const iso = (d: Date) => d.toISOString().slice(0, 10);
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const NUM: Record<string, number> = { a: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12 };

/** The period a question names; the last 90 days when it names none. The record starts in 2018. */
export function periodIn(question: string, now: Date): AskPeriod {
  const q = norm(question);
  const today = iso(now);
  const year = now.getUTCFullYear();
  const back = (days: number, label: string): AskPeriod => ({ from: iso(new Date(now.getTime() - days * DAY)), to: today, label, stated: true });
  let m: RegExpMatchArray | null;
  if ((m = q.match(/\b(?:between|from)\s+(20[12]\d)\s+(?:and|to)\s+(20[12]\d)\b/))) {
    const a = Math.min(Number(m[1]), Number(m[2]));
    const b = Math.max(Number(m[1]), Number(m[2]));
    return { from: `${a}-01-01`, to: b >= year ? today : `${b}-12-31`, label: `between ${a} and ${b}`, stated: true };
  }
  if ((m = q.match(new RegExp(`\\bsince\\s+(${MONTHS.join("|")})\\s+(20[12]\\d)\\b`)))) {
    const mm = String(MONTHS.indexOf(m[1]) + 1).padStart(2, "0");
    return { from: `${m[2]}-${mm}-01`, to: today, label: `since ${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}`, stated: true };
  }
  if ((m = q.match(/\bsince\s+(20[12]\d)\b/))) return { from: `${m[1]}-01-01`, to: today, label: `since ${m[1]}`, stated: true };
  if ((m = q.match(/\b(?:in|during|for)\s+(20[12]\d)\b/)) && Number(m[1]) <= year) {
    return { from: `${m[1]}-01-01`, to: Number(m[1]) === year ? today : `${m[1]}-12-31`, label: `in ${m[1]}`, stated: true };
  }
  if ((m = q.match(/\b(?:last|past)\s+(\d{1,3}|a|one|two|three|four|five|six|seven|eight|nine|ten|twelve)?\s*(day|week|month|year)s?\b/))) {
    const n = m[1] ? (NUM[m[1]] ?? Number(m[1])) : 1;
    const unit = { day: 1, week: 7, month: 30, year: 365 }[m[2] as "day" | "week" | "month" | "year"];
    const days = Math.min(n * unit, 365 * 9);
    return back(days, `in the last ${n === 1 ? "" : `${n} `}${m[2]}${n === 1 ? "" : "s"}`);
  }
  if (/\bthis year\b/.test(q)) return { from: `${year}-01-01`, to: today, label: "this year", stated: true };
  if (/\bthis month\b/.test(q)) return { from: `${today.slice(0, 7)}-01`, to: today, label: "this month", stated: true };
  if (/\b(this week|recently|lately|now|today|currently|at the moment)\b/.test(q)) return { ...back(30, "in the last 30 days"), stated: /\bthis week\b/.test(q) };
  return { from: iso(new Date(now.getTime() - 90 * DAY)), to: today, label: "in the last 90 days", stated: false };
}

/** Keep a period inside the record and in order (the verifier's check on dates, also applied to a model's reading). */
export function checkPeriod(p: AskPeriod, now: Date): AskPeriod {
  const today = iso(now);
  const ok = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
  let from = ok(p.from) ? p.from : iso(new Date(now.getTime() - 90 * DAY));
  let to = ok(p.to) ? p.to : today;
  if (to > today) to = today;
  if (from < "2018-01-01") from = "2018-01-01";
  if (from > to) from = iso(new Date(Date.parse(to) - 90 * DAY));
  return { ...p, from, to };
}

/** A pair of coordinates written in the question, inside Ghana's box. */
export function pointIn(question: string): { lat: number; lon: number } | null {
  const m = question.match(/(-?\d{1,2}\.\d{2,6})\s*[,; ]\s*(-?\d{1,2}\.\d{2,6})/);
  if (!m) return null;
  const lat = Number(m[1]);
  const lon = Number(m[2]);
  return lat >= 4.5 && lat <= 11.3 && lon >= -3.4 && lon <= 1.3 ? { lat, lon } : null;
}
