import { sql } from "drizzle-orm";
import type { AskPlace, PlaceKind } from "@/lib/ask/types";
import { getDb, rows as toRows } from "@/lib/db/client";
import { slugify } from "@/lib/domain/scorecards";
import { TtlCache } from "@/lib/server/explore/cache";

/**
 * Names Ask GhanaWatch can place: regions, districts, forest reserves and other protected areas, towns and
 * villages, rivers. Built from the database once an hour. A name that means several things goes to the
 * most useful one first (a district before the town it is named after, because the district has
 * statistics), and the others are offered as alternatives.
 */
export interface GazEntry {
  kind: PlaceKind;
  name: string;
  lat: number;
  lon: number;
  boundaryId?: string;
  slug?: string;
  radiusKm?: number;
}

export interface Gazetteer {
  byAlias: Map<string, GazEntry[]>;
  /** Aliases of districts and regions, for spelling slips. */
  adminAliases: string[];
  maxWords: number;
}

const ORDER: PlaceKind[] = ["district", "region", "reserve", "town", "river", "point", "country"];
const cache = new TtlCache<Gazetteer>(1, 3_600_000);

export const norm = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

const ADMIN_SUFFIX = /\s+(metropolitan|municipal|district|metro|region)(\s+assembly)?$/;
const RESERVE_SUFFIX = /\s+(forest reserve|forest|reserve|national park|resource reserve|wildlife sanctuary|game production reserve)$/;

const GENERIC_FIRST = new Set(["north", "south", "east", "west", "upper", "lower", "river", "mount", "great", "little", "black", "white", "green", "northern", "southern", "eastern", "western", "central"]);

/** The ways people write a name: with and without "Municipal", "Forest Reserve", "River". (Pure; exported for tests.) */
export function aliasesOf(kind: PlaceKind, name: string): string[] {
  const n = norm(name);
  const out = new Set([n]);
  if (kind === "district" || kind === "region") {
    let short = n;
    while (ADMIN_SUFFIX.test(short)) short = short.replace(ADMIN_SUFFIX, "");
    out.add(short);
    if (kind === "region") out.add(`${short} region`);
  } else if (kind === "reserve") {
    const short = n.replace(RESERVE_SUFFIX, "");
    out.add(short);
    out.add(`${short} forest`);
    out.add(`${short} forest reserve`);
    out.add(`${short} reserve`);
    // "Atewa forest" for Atewa Range Forest Reserve: the first word is how people name a reserve.
    const first = short.split(" ")[0];
    if (first.length >= 5 && !GENERIC_FIRST.has(first)) {
      out.add(first);
      out.add(`${first} forest`);
      out.add(`${first} reserve`);
      out.add(`${first} forest reserve`);
    }
  } else if (kind === "river") {
    const short = n.replace(/^(river)\s+/, "").replace(/\s+(river)$/, "");
    out.add(`${short} river`);
    out.add(`river ${short}`);
  }
  return [...out].filter((a) => a.length >= 3);
}

export function buildGazetteer(entries: GazEntry[]): Gazetteer {
  const byAlias = new Map<string, GazEntry[]>();
  const adminAliases = new Set<string>();
  let maxWords = 1;
  for (const e of entries) {
    for (const a of aliasesOf(e.kind, e.name)) {
      const list = byAlias.get(a) ?? [];
      if (!list.some((x) => x.kind === e.kind && Math.abs(x.lat - e.lat) < 0.02 && Math.abs(x.lon - e.lon) < 0.02)) list.push(e);
      byAlias.set(a, list);
      maxWords = Math.max(maxWords, a.split(" ").length);
      if (e.kind === "district" || e.kind === "region") adminAliases.add(a);
    }
  }
  for (const list of byAlias.values()) list.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
  return { byAlias, adminAliases: [...adminAliases], maxWords: Math.min(maxWords, 6) };
}

export async function gazetteer(): Promise<Gazetteer> {
  return cache.get("g", async () => {
    const db = await getDb();
    const admin = toRows<{ id: string; level: string; name: string; lon: number | null; lat: number | null }>(
      await db.execute(sql`select id::text, level, name, centroid_lon::float as lon, centroid_lat::float as lat from admin_boundaries`),
    );
    const ctx = toRows<{ kind: string; name: string; lon: number; lat: number; w: number | null; s: number | null; e: number | null; n: number | null }>(
      await db.execute(sql`
        select kind, name, centroid_lon::float as lon, centroid_lat::float as lat,
               bbox_min_lon::float as w, bbox_min_lat::float as s, bbox_max_lon::float as e, bbox_max_lat::float as n
        from context_features
        where name is not null and length(name) between 3 and 60 and kind in ('settlement', 'protected_area', 'waterway')`),
    );
    const entries: GazEntry[] = [];
    for (const a of admin) {
      if (a.lon == null || a.lat == null) continue;
      entries.push({ kind: a.level === "region" ? "region" : "district", name: a.name, lon: a.lon, lat: a.lat, boundaryId: a.id, slug: slugify(a.name) });
    }
    for (const c of ctx) {
      const kind: PlaceKind = c.kind === "protected_area" ? "reserve" : c.kind === "waterway" ? "river" : "town";
      // A reserve is searched out to its own extent; a town or a river point to 5 km.
      const span = c.w != null && c.e != null && c.s != null && c.n != null ? (Math.max(c.e - c.w, c.n - c.s) * 111) / 2 : 0;
      entries.push({ kind, name: c.name, lon: c.lon, lat: c.lat, radiusKm: kind === "reserve" ? Math.min(40, Math.max(3, Math.round(span + 1))) : 5, slug: kind === "reserve" ? slugify(c.name) : undefined });
    }
    return buildGazetteer(entries);
  });
}

/** Edit distance, stopping early once it passes `max`. */
export function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      best = Math.min(best, cur[j]);
    }
    if (best > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

const STOP = new Set(["what", "where", "when", "which", "there", "their", "about", "around", "since", "ghana", "last", "this", "that", "have", "been", "many", "much", "show", "tell", "near", "happening", "happened", "changed", "change", "forest", "river", "water", "mining", "fires", "fire", "flood", "floods", "today", "year", "month", "week", "area", "town", "district", "region", "reserve", "illegal", "galamsey", "quality", "level", "levels", "coast", "track", "tracks", "road", "roads", "heat", "hot", "rain"]);

/**
 * The place a question names: the longest known name in it, else a district or region spelt nearly right.
 * Returns the entries for that name (best first) and the words it used. (Pure; exported for tests.)
 */
export function findPlace(question: string, g: Gazetteer): { entries: GazEntry[]; matched: string; corrected: boolean } | null {
  const words = norm(question).split(" ").filter(Boolean);
  for (let len = Math.min(g.maxWords, words.length); len >= 1; len--) {
    let best: { entries: GazEntry[]; matched: string } | null = null;
    for (let i = 0; i + len <= words.length; i++) {
      const phrase = words.slice(i, i + len).join(" ");
      if (len === 1 && STOP.has(phrase)) continue;
      const hit = g.byAlias.get(phrase);
      if (hit && (!best || ORDER.indexOf(hit[0].kind) < ORDER.indexOf(best.entries[0].kind))) best = { entries: hit, matched: phrase };
    }
    if (best) return { ...best, corrected: false };
  }
  // A spelling slip in a district or region name: one letter off, two for long names.
  let near: { alias: string; d: number; phrase: string } | null = null;
  for (let len = Math.min(3, words.length); len >= 1; len--) {
    for (let i = 0; i + len <= words.length; i++) {
      const phrase = words.slice(i, i + len).join(" ");
      if (phrase.length < 5 || (len === 1 && STOP.has(phrase))) continue;
      const max = phrase.length >= 9 ? 2 : 1;
      for (const alias of g.adminAliases) {
        const d = editDistance(phrase, alias, max);
        if (d <= max && (!near || d < near.d)) near = { alias, d, phrase };
      }
    }
  }
  if (near) return { entries: g.byAlias.get(near.alias)!, matched: near.phrase, corrected: true };
  return null;
}

export function toPlace(e: GazEntry): AskPlace {
  return { kind: e.kind, name: e.name, lat: e.lat, lon: e.lon, boundaryId: e.boundaryId, slug: e.slug, radiusKm: e.radiusKm };
}
