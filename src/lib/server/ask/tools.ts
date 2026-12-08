import { sql, type SQL } from "drizzle-orm";
import type { AskPeriod, AskPlace, AskTopic, Finding } from "@/lib/ask/types";
import { getDb, rows as toRows } from "@/lib/db/client";
import { districtAirHeat } from "@/lib/db/repo/air-heat";
import { districtCoast } from "@/lib/db/repo/coast";
import { districtRainOutlook } from "@/lib/db/repo/floods";
import { reservoirCards, reservoirsInDistrict } from "@/lib/db/repo/reservoirs";
import { scorecards } from "@/lib/db/repo/scorecards";
import { describeChange, timelineChange } from "@/lib/explore/timeline";
import { placeTimeline } from "@/lib/server/explore/timeline";
import { norm } from "./gazetteer";

/**
 * The fixed tools Ask GhanaWatch may use. Each reads GhanaWatch's own record for one subject, in one place
 * and period, and returns a finding: what was found, the figures, the records behind them and where they
 * come from. A tool never guesses: "none" means it looked and the record holds nothing; "na" means the
 * subject does not apply to that place. Every number in an answer comes from here.
 */
const AQI_WORDS: Record<string, string> = { good: "good", moderate: "moderate", sensitive: "unhealthy for sensitive people", unhealthy: "unhealthy", veryUnhealthy: "very unhealthy", hazardous: "hazardous" };
const HEAT_WORDS: Record<string, string> = { none: "no heat stress", caution: "caution", extremeCaution: "extreme caution", danger: "danger", extremeDanger: "extreme danger" };

const day = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const ha = (v: number) => (v >= 100 ? Math.round(v).toLocaleString("en-GB") : v >= 10 ? v.toFixed(0) : v.toFixed(1));
const plural = (n: number, one: string, many: string) => `${n.toLocaleString("en-GB")} ${n === 1 ? one : many}`;

/** "in Obuasi Municipal", "within 5 km of Kyebi", "across Ghana". */
export function whereWords(p: AskPlace): string {
  if (p.kind === "country") return "across Ghana";
  if (p.kind === "region") return `in the ${p.name}`;
  if (p.kind === "district") return `in ${p.name}`;
  if (p.kind === "reserve") return `in and around ${p.name}`;
  return `within ${p.radiusKm ?? 5} km of ${p.name}`;
}

function areaFilter(p: AskPlace): SQL {
  if (p.kind === "country") return sql`true`;
  if (p.kind === "district") return sql`e.district_id = ${p.boundaryId}::uuid`;
  if (p.kind === "region") return sql`e.district_id in (select id from admin_boundaries where parent_id = ${p.boundaryId}::uuid)`;
  const r = (p.radiusKm ?? 5) / 111.32;
  const kx = Math.cos((p.lat * Math.PI) / 180);
  return sql`e.centroid_lat between ${p.lat - r} and ${p.lat + r} and e.centroid_lon between ${p.lon - r / kx} and ${p.lon + r / kx}
    and power((e.centroid_lon - ${p.lon}) * ${kx}, 2) + power(e.centroid_lat - ${p.lat}, 2) <= ${r * r}`;
}

interface EventSpec {
  topic: AskTopic;
  title: string;
  cond: SQL;
  one: string;
  many: string;
  /** Whether the hectares are worth stating (not for fires or tracks). */
  area: boolean;
  nothing: string;
  source: string;
  link: (p: AskPlace) => { label: string; href: string };
}

const mapLink = (p: AskPlace, type: string) => ({ label: "Open these on the map", href: `/map?lat=${p.lat.toFixed(4)}&lon=${p.lon.toFixed(4)}&z=${p.kind === "country" ? 7 : p.kind === "region" ? 8 : 11}&type=${type}&hours=2160` });

const EVENTS: Record<"mining" | "forest" | "tracks" | "fires" | "floods" | "rivers", EventSpec> = {
  mining: {
    topic: "mining",
    title: "Mining",
    cond: sql`e.type = 'surface_disturbance'`,
    one: "site of ground dug or disturbed in the way mining does",
    many: "sites of ground dug or disturbed in the way mining does",
    area: true,
    nothing: "no ground disturbed in the way mining does",
    source: "GhanaWatch detections from Sentinel-2 and Sentinel-1 (medium and high confidence)",
    link: (p) => mapLink(p, "surface_disturbance"),
  },
  forest: {
    topic: "forest",
    title: "Forest and vegetation",
    cond: sql`e.type = 'vegetation_loss' and coalesce(e.properties->>'signature', '') <> 'new_road'`,
    one: "patch of tree cover or vegetation lost",
    many: "patches of tree cover or vegetation lost",
    area: true,
    nothing: "no loss of tree cover",
    source: "GhanaWatch's Sentinel-2 scan and Global Forest Watch integrated alerts",
    link: (p) => mapLink(p, "vegetation_loss"),
  },
  tracks: {
    topic: "tracks",
    title: "New tracks into forest",
    cond: sql`e.properties->>'signature' = 'new_road'`,
    one: "new track cut through forest",
    many: "new tracks cut through forest",
    area: false,
    nothing: "no new track cut through forest",
    source: "GhanaWatch's 10 m Sentinel-2 scan of forest reserves",
    link: (p) => mapLink(p, "vegetation_loss"),
  },
  fires: {
    topic: "fires",
    title: "Fires",
    cond: sql`e.type = 'fire'`,
    one: "fire seen from space",
    many: "fires seen from space",
    area: false,
    nothing: "no fire seen from space",
    source: "NASA FIRMS active-fire detections (VIIRS and MODIS)",
    link: (p) => mapLink(p, "fire"),
  },
  floods: {
    topic: "floods",
    title: "Floods",
    cond: sql`e.type = 'flood_risk'`,
    one: "flood or flood warning",
    many: "floods or flood warnings",
    area: false,
    nothing: "no flood or flood warning",
    source: "Sentinel-1 radar flood mapping, GloFAS river forecasts and rainfall forecasts",
    link: () => ({ label: "Floods", href: "/floods" }),
  },
  rivers: {
    topic: "rivers",
    title: "Rivers and water",
    cond: sql`e.type = 'water_change'`,
    one: "stretch of muddy river or new pond",
    many: "stretches of muddy river or new ponds",
    area: true,
    nothing: "no muddy river or new pond",
    source: "GhanaWatch's Sentinel-2 water turbidity and open-water scan",
    link: () => ({ label: "Rivers", href: "/rivers" }),
  },
};

async function eventsFinding(spec: EventSpec, place: AskPlace, period: AskPeriod): Promise<Finding> {
  const db = await getDb();
  const base = sql`from change_events e where ${spec.cond} and ${areaFilter(place)} and e.status <> 'dismissed' and e.confidence in ('medium', 'high')
    and e.image_date between ${period.from}::date and ${period.to}::date`;
  const [tot] = toRows<{ n: number; ha: number | null; latest: string | null; urgent: number }>(
    await db.execute(sql`select count(*)::int as n, sum(e.area_ha)::float as ha, max(e.image_date)::text as latest, count(*) filter (where e.severity = 'urgent')::int as urgent ${base}`),
  );
  const where = whereWords(place);
  const when = period.label;
  if (!tot?.n) {
    return { topic: spec.topic, title: spec.title, status: "none", text: `GhanaWatch's record shows ${spec.nothing} ${where} ${when}.`, figures: [], items: [], links: [spec.link(place)], source: spec.source };
  }
  const top = toRows<{ id: string; title: string; d: string; ha: number | null; district: string | null }>(
    await db.execute(sql`
      select e.id::text, e.title_en as title, e.image_date::text as d, e.area_ha::float as ha, (select name from admin_boundaries b where b.id = e.district_id) as district
      ${base} order by case e.severity when 'urgent' then 0 when 'elevated' then 1 else 2 end, e.area_ha desc nulls last, e.image_date desc limit 5`),
  );
  const figures = [{ label: spec.many[0].toUpperCase() + spec.many.slice(1), value: tot.n.toLocaleString("en-GB") }];
  if (spec.area && tot.ha) figures.push({ label: "Total area", value: `${ha(tot.ha)} ha` });
  if (tot.urgent) figures.push({ label: "Rated urgent", value: String(tot.urgent) });
  if (tot.latest) figures.push({ label: "Most recent", value: day(tot.latest) });
  const areaText = spec.area && tot.ha ? `, ${ha(tot.ha)} hectares in all` : "";
  return {
    topic: spec.topic,
    title: spec.title,
    status: "found",
    text: `GhanaWatch found ${plural(tot.n, spec.one, spec.many)} ${where} ${when}${areaText}; the most recent was seen on ${day(tot.latest!)}.`,
    figures,
    items: top.map((r) => ({ title: r.title, meta: [day(r.d), r.ha ? `${ha(r.ha)} ha` : null, place.kind === "district" ? null : r.district].filter(Boolean).join(" · "), href: `/event/${r.id}` })),
    links: [spec.link(place)],
    source: spec.source,
  };
}

async function districtOf(p: AskPlace): Promise<{ id: string; name: string; slug: string } | null> {
  if (p.kind === "district" && p.boundaryId) return { id: p.boundaryId, name: p.name, slug: p.slug ?? "" };
  if (p.districtId) return { id: p.districtId, name: p.districtName ?? "", slug: p.districtSlug ?? "" };
  return null;
}

const na = (topic: AskTopic, title: string, text: string, source: string, links: Finding["links"] = []): Finding => ({ topic, title, status: "na", text, figures: [], items: [], links, source });

async function miningFinding(place: AskPlace, period: AskPeriod): Promise<Finding> {
  const f = await eventsFinding(EVENTS.mining, place, period);
  // For a district, the standing record as well: its place in the national ranking.
  if (place.kind === "district") {
    const card = (await scorecards()).districts.find((d) => d.id === place.boundaryId);
    if (card && card.miningHa > 0) {
      f.figures.push({ label: "On record in all", value: `${ha(card.miningHa)} ha at ${card.miningSites} sites` });
      if (card.rank) f.figures.push({ label: "National rank", value: `${card.rank} of the districts with mining` });
      f.text += ` In all, the record holds ${ha(card.miningHa)} hectares of likely mining at ${plural(card.miningSites, "site", "sites")} in the district${card.rank ? `, which ranks it ${card.rank} in the country` : ""}.`;
      if (f.status === "none") f.status = "found";
    }
    if (place.slug) f.links.unshift({ label: `${place.name} district page`, href: `/districts/${place.slug}` });
  }
  return f;
}

async function airFinding(place: AskPlace, heat: boolean): Promise<Finding> {
  const title = heat ? "Heat" : "Air quality";
  const source = "Open-Meteo forecasts (Copernicus CAMS air quality; heat index by the US National Weather Service formula)";
  const d = await districtOf(place);
  if (!d) return na(heat ? "heat" : "air", title, `Air and heat are forecast per district; name a district or town to get ${heat ? "its heat" : "its air quality"}.`, source, [{ label: "Air and heat across Ghana", href: "/air" }]);
  const a = await districtAirHeat(d.id);
  const today = a?.days[0];
  if (!a || !today) return { topic: heat ? "heat" : "air", title, status: "none", text: `There is no current ${heat ? "heat" : "air quality"} forecast on record for ${d.name}.`, figures: [], items: [], links: [{ label: "Air and heat", href: "/air" }], source };
  if (heat) {
    const peak = a.days.reduce((m, x) => ((x.feelsLikeMaxC ?? -99) > (m.feelsLikeMaxC ?? -99) ? x : m), today);
    return {
      topic: "heat",
      title,
      status: "found",
      text: `In ${d.name} today it will feel like ${Math.round(today.feelsLikeMaxC ?? today.tempMaxC ?? 0)}°C at the hottest (${HEAT_WORDS[today.heatLevel ?? "none"]}); the hottest day ahead is ${day(peak.day)} at ${Math.round(peak.feelsLikeMaxC ?? 0)}°C.`,
      figures: [
        { label: "Feels like, today", value: `${Math.round(today.feelsLikeMaxC ?? 0)}°C` },
        { label: "Air temperature, today", value: `${Math.round(today.tempMaxC ?? 0)}°C` },
        { label: "Heat level", value: HEAT_WORDS[today.heatLevel ?? "none"] },
      ],
      items: [],
      links: [{ label: "Air and heat", href: "/air" }],
      source,
    };
  }
  return {
    topic: "air",
    title,
    status: "found",
    text: `The air in ${d.name} today is ${AQI_WORDS[today.aqiLevel ?? "good"]}${today.aqi != null ? ` (air quality index ${Math.round(today.aqi)})` : ""}${today.pm25 != null ? `, with fine particles at ${Math.round(today.pm25)} µg/m³` : ""}.`,
    figures: [
      { label: "Air quality index", value: today.aqi != null ? String(Math.round(today.aqi)) : "n/a" },
      { label: "Fine particles (PM2.5)", value: today.pm25 != null ? `${Math.round(today.pm25)} µg/m³` : "n/a" },
      { label: "Dust", value: today.dust != null ? `${Math.round(today.dust)} µg/m³` : "n/a" },
    ],
    items: [],
    links: [{ label: "Air and heat", href: "/air" }],
    source,
  };
}

async function floodsFinding(place: AskPlace, period: AskPeriod): Promise<Finding> {
  const f = await eventsFinding(EVENTS.floods, place, period);
  const d = await districtOf(place);
  const rain = d ? await districtRainOutlook(d.id) : null;
  if (rain) {
    const wet = rain.days.reduce((m, x) => (x.mm > m.mm ? x : m), rain.days[0]);
    f.figures.push({ label: "Wettest day ahead", value: `${Math.round(wet.mm)} mm on ${day(wet.day)}` });
    f.text += ` The forecast for ${rain.district} has its wettest day on ${day(wet.day)}, with ${Math.round(wet.mm)} mm of rain${wet.mm >= 50 ? ", which is heavy enough to flood low ground" : ""}.`;
    if (f.status === "none") f.status = "found";
  }
  return f;
}

async function reservoirsFinding(place: AskPlace, question: string): Promise<Finding> {
  const source = "GhanaWatch's Sentinel-1 radar measurement of each water body's surface";
  const all = await reservoirCards();
  const q = norm(question);
  const named = all.filter((c) => q.includes(norm(c.name).split(" ")[0]) || q.includes(c.slug));
  const d = await districtOf(place);
  const cards = named.length ? named : d ? await reservoirsInDistrict(d.id) : place.kind === "country" ? all : [];
  const measured = cards.filter((c) => c.summary.latest);
  const links = [{ label: "Reservoirs and lakes", href: "/reservoirs" }];
  if (!measured.length) {
    return cards.length || place.kind === "country"
      ? { topic: "reservoirs", title: "Reservoirs and lakes", status: "none", text: "The watched reservoirs have not yet been measured.", figures: [], items: [], links, source }
      : na("reservoirs", "Reservoirs and lakes", `None of the reservoirs and lakes GhanaWatch measures is ${whereWords(place)}.`, source, links);
  }
  const line = (c: (typeof measured)[number]) => {
    const s = c.summary;
    const pct = Math.round(s.latest!.waterPct);
    const ch = s.changeYear != null && Math.abs(s.changeYear) >= 1 ? `, ${Math.abs(Math.round(s.changeYear))} points ${s.changeYear < 0 ? "lower" : "higher"} than a year before` : "";
    return `${c.name} covered ${pct}% of its largest extent on ${day(s.latest!.date)}${ch}`;
  };
  return {
    topic: "reservoirs",
    title: "Reservoirs and lakes",
    status: "found",
    text: `${measured.slice(0, 3).map(line).join("; ")}.`,
    figures: measured.slice(0, 6).map((c) => ({ label: c.name, value: `${Math.round(c.summary.latest!.waterPct)}% of largest extent${c.summary.trend ? `, ${c.summary.trend}` : ""}` })),
    items: [],
    links,
    source,
  };
}

async function coastFinding(place: AskPlace): Promise<Finding> {
  const source = "Digital Earth Africa Coastlines (annual shorelines from Landsat, 2000 onwards)";
  const links = [{ label: "Coast", href: "/coast" }];
  const d = await districtOf(place);
  if (!d) return na("coast", "Coast", "Coastal change is measured per coastal district; name one, or a coastal town.", source, links);
  const c = await districtCoast(d.id);
  if (!c) return na("coast", "Coast", `${d.name} has no measured coastline.`, source, links);
  return {
    topic: "coast",
    title: "Coast",
    status: "found",
    text: c.retreatingKm
      ? `Of the ${c.km} km of ${d.name}'s coast that are measured, ${c.retreatingKm} km ${c.retreatingKm === 1 ? "is" : "are"} retreating${c.worstRate != null ? `, fastest${c.worstPlace ? ` near ${c.worstPlace}` : ""} at ${Math.abs(c.worstRate).toFixed(1)} m a year` : ""}.`
      : `None of the ${c.km} km of ${d.name}'s measured coast is retreating at a significant rate.`,
    figures: [
      { label: "Coast measured", value: `${c.km} km` },
      { label: "Retreating", value: `${c.retreatingKm} km` },
      ...(c.worstRate != null ? [{ label: "Fastest retreat", value: `${Math.abs(c.worstRate).toFixed(1)} m a year` }] : []),
    ],
    items: [],
    links,
    source,
  };
}

async function changeFinding(place: AskPlace): Promise<Finding> {
  const source = "GhanaWatch's dry-season Sentinel-2 composites, January to March each year since 2018, within 1 km";
  if (place.kind === "country" || place.kind === "region" || place.kind === "district") {
    return na("change", "Change over time", `The Time machine measures the ground within 1 km of a spot, so it needs a town, a reserve or a point on the map, not a whole ${place.kind === "country" ? "country" : place.kind}.`, source, [{ label: "Choose a spot on the map", href: "/map" }]);
  }
  const href = `/timeline?lat=${place.lat.toFixed(3)}&lon=${place.lon.toFixed(3)}`;
  const t = await placeTimeline(place.lon, place.lat);
  const c = timelineChange(t.years);
  if (!c) return { topic: "change", title: "Change over time", status: "none", text: `There are not yet two clear dry seasons on record at ${place.name}.`, figures: [], items: [], links: [{ label: "Open the Time machine", href }], source };
  return {
    topic: "change",
    title: "Change over time",
    status: "found",
    text: `At ${place.name}: ${describeChange(c, t.areaHa).replace(/^B/, "b")}`,
    figures: [
      { label: `Dense vegetation, ${c.first.year}`, value: `${Math.round(c.first.densePct)}%` },
      { label: `Dense vegetation, ${c.last.year}`, value: `${Math.round(c.last.densePct)}%` },
      { label: `Bare or built-up, ${c.first.year}`, value: `${Math.round(c.first.barePct)}%` },
      { label: `Bare or built-up, ${c.last.year}`, value: `${Math.round(c.last.barePct)}%` },
    ],
    items: [],
    links: [
      { label: "Open the Time machine", href },
      { label: "Download the film", href: `/api/v1/explore/timelapse?lat=${place.lat.toFixed(3)}&lon=${place.lon.toFixed(3)}` },
    ],
    source,
  };
}

export async function runTool(topic: AskTopic, place: AskPlace, period: AskPeriod, question: string): Promise<Finding> {
  switch (topic) {
    case "mining":
      return miningFinding(place, period);
    case "forest":
    case "tracks":
    case "fires":
    case "rivers":
      return eventsFinding(EVENTS[topic], place, period);
    case "floods":
      return floodsFinding(place, period);
    case "air":
      return airFinding(place, false);
    case "heat":
      return airFinding(place, true);
    case "reservoirs":
      return reservoirsFinding(place, question);
    case "coast":
      return coastFinding(place);
    case "change":
      return changeFinding(place);
  }
}
