import { sql } from "drizzle-orm";
import { getDb, rows as toRows } from "@/lib/db/client";
import { COVER_RULES, TIMELINE_FIRST_YEAR, TIMELINE_RADIUS_M, type Timeline, type TimelineYear } from "@/lib/explore/timeline";
import { composite, type SceneBands, VALID_SCL } from "@/pipeline/s2/analysis";
import { makeGrid } from "@/pipeline/s2/cog";
import { epsgFor, loadScene, toProj } from "@/pipeline/s2/process";
import { searchScenes, type Scene } from "@/pipeline/s2/stac";
import { roundCoord, Semaphore, TtlCache } from "./cache";
import { getJson } from "./fetch";
import { parseSceneId } from "./passes";

/**
 * The Time machine's measurements for a spot: for every dry season since 2018, a cloud-masked Sentinel-2
 * composite (the clearest passes of January to March, 20 m pixels) of the ground within 1 km, and the
 * share of it under dense vegetation, other vegetation, bare ground and open water. The same months, the
 * same rules and the same circle every year, so the years compare. January to March is used because the sky
 * is clearest then, grass has dried so bare ground is not hidden, and the vegetation is at the same stage of
 * its year each time. Harmattan haze can still dull a whole season; a year that drops and fully recovers the
 * next is marked unreliable (flagSpikes) and left out of comparisons.
 *
 * A finished season never changes, so results are kept in the database (place_timelines) and the current
 * season is refreshed after REFRESH_DAYS.
 */
const RES_M = 20;
const MAX_SCENES = 6;
const REFRESH_DAYS = 10;
const DAY = 86_400_000;
const slots = new Semaphore(8);
/** Whole timelines being computed at once; each reads a few dozen small windows. */
const builds = new Semaphore(3, 12);
const memory = new TtlCache<Timeline>(300, 6 * 3_600_000);

const r1 = (v: number) => Math.round(v * 10) / 10;

function season(year: number) {
  return { from: `${year}-01-01`, to: `${year}-03-31` };
}

function pick(scenes: Scene[], epsg: number): Scene[] {
  const usable = scenes.filter((s) => parseSceneId(s.id));
  const same = usable.filter((s) => s.epsg === epsg);
  return (same.length ? same : usable).sort((a, b) => a.cloud - b.cloud).slice(0, MAX_SCENES);
}

/** Cover shares of one season's composite inside the circle (pure; exported for tests). */
export function coverShares(c: { ndvi: Float32Array; ndwi: Float32Array; count: Uint8Array }, inside: Uint8Array) {
  let within = 0;
  let seen = 0;
  let dense = 0;
  let bare = 0;
  let water = 0;
  for (let i = 0; i < inside.length; i++) {
    if (!inside[i]) continue;
    within++;
    if (!c.count[i]) continue;
    seen++;
    if (c.ndwi[i] >= COVER_RULES.waterNdwi) water++;
    else if (c.ndvi[i] >= COVER_RULES.denseNdvi) dense++;
    else if (c.ndvi[i] <= COVER_RULES.bareNdvi) bare++;
  }
  const pct = (k: number) => (seen ? (k / seen) * 100 : 0);
  const densePct = r1(pct(dense));
  const barePct = r1(pct(bare));
  const waterPct = r1(pct(water));
  return { densePct, barePct, waterPct, otherPct: seen ? r1(Math.max(0, 100 - densePct - barePct - waterPct)) : 0, clearShare: within ? Math.round((seen / within) * 100) / 100 : 0 };
}

/**
 * Vegetation does not lose a quarter of the ground in one season and have it all back the next: a year that
 * stands 25 points or more below (or above) both its neighbours, which agree with each other within 10, was
 * a hazy season, not a change on the ground. The first and last years are judged against the two beside
 * them. (Pure; exported for tests.)
 */
export function flagSpikes(years: TimelineYear[]): TimelineYear[] {
  const ok = years.filter((y) => y.status === "ok");
  const odd = new Set<number>();
  for (let i = 0; i < ok.length; i++) {
    const a = ok[i === 0 ? 1 : i - 1];
    const b = ok[i === 0 ? 2 : i === ok.length - 1 ? i - 2 : i + 1];
    if (!a || !b) continue;
    const d1 = ok[i].densePct - a.densePct;
    const d2 = ok[i].densePct - b.densePct;
    // The newest year can be a real, sudden clearing; only an older year can be shown to have recovered.
    if (i === ok.length - 1) continue;
    if (Math.abs(d1) >= 25 && Math.abs(d2) >= 25 && Math.sign(d1) === Math.sign(d2) && Math.abs(a.densePct - b.densePct) <= 10) odd.add(ok[i].year);
  }
  return years.map((y) => (odd.has(y.year) ? { ...y, status: "unreliable" as const } : y));
}

async function oneYear(year: number, lon: number, lat: number, now: Date): Promise<TimelineYear> {
  const s = season(year);
  const from = new Date(`${s.from}T00:00:00Z`);
  const to = new Date(Math.min(new Date(`${s.to}T23:59:59Z`).getTime(), now.getTime()));
  const empty: TimelineYear = { year, ...s, status: "no-imagery", densePct: 0, otherPct: 0, barePct: 0, waterPct: 0, clearShare: 0, scenes: 0, frame: null };
  if (to <= from) return empty;
  const d = (TIMELINE_RADIUS_M * 1.1) / 111_000;
  const bbox: [number, number, number, number] = [lon - d, lat - d, lon + d, lat + d];
  const fetchJson = <T,>(url: string, init?: RequestInit) => getJson<T>(url, { ...init, timeoutMs: 20_000 });
  const found = await searchScenes(fetchJson, bbox, from, to, 60);
  let epsg = epsgFor(lon);
  const scenes = pick(found, epsg);
  if (!scenes.length) return empty;
  if (scenes[0].epsg !== epsg) epsg = scenes[0].epsg;
  const [x, y] = toProj(epsg, lon, lat);
  const half = TIMELINE_RADIUS_M + RES_M;
  const grid = makeGrid([x - half, y - half, x + half, y + half], RES_M);
  const n = grid.width * grid.height;
  const loaded = (await Promise.all(scenes.map((sc) => slots.run(() => loadScene(sc, grid)).catch(() => null)))).filter((b): b is SceneBands => b !== null);
  if (!loaded.length) return empty;
  const inside = new Uint8Array(n);
  for (let row = 0; row < grid.height; row++) {
    for (let col = 0; col < grid.width; col++) {
      const px = grid.bbox[0] + (col + 0.5) * RES_M;
      const py = grid.bbox[3] - (row + 0.5) * RES_M;
      if (Math.hypot(px - x, py - y) <= TIMELINE_RADIUS_M) inside[row * grid.width + col] = 1;
    }
  }
  const shares = coverShares(composite(loaded, n), inside);
  // The picture: the pass that saw most of the circle clearly.
  let best: { b: SceneBands; clear: number } | null = null;
  for (const b of loaded) {
    let clear = 0;
    for (let i = 0; i < n; i++) if (inside[i] && VALID_SCL.has(b.scl[i])) clear++;
    if (!best || clear > best.clear) best = { b, clear };
  }
  const frame = best
    ? { scene: best.b.sceneId, date: best.b.date, url: `/api/v1/explore/pass?${new URLSearchParams({ scene: best.b.sceneId, lat: String(lat), lon: String(lon) })}` }
    : null;
  return { year, ...s, status: shares.clearShare >= 0.6 ? "ok" : "cloudy", ...shares, scenes: loaded.length, frame };
}

async function build(lon: number, lat: number, now: Date, kept: Map<number, TimelineYear>): Promise<Timeline> {
  const lastYear = now.getUTCFullYear();
  const years: number[] = [];
  for (let y = TIMELINE_FIRST_YEAR; y <= lastYear; y++) years.push(y);
  const notes: string[] = [];
  const out = await Promise.all(
    years.map((y) => {
      // A finished season that was read well does not change.
      const old = kept.get(y);
      if (old && old.status !== "cloudy" && old.status !== "no-imagery" && new Date(`${old.to}T23:59:59Z`) < now) return old;
      return oneYear(y, lon, lat, now).catch((e: unknown) => {
        notes.push(`${y}: ${e instanceof Error ? e.message : String(e)}`);
        return null;
      });
    }),
  );
  const list = flagSpikes(out.filter((v): v is TimelineYear => v !== null).filter((v, i, a) => v.status !== "no-imagery" || i < a.length - 1));
  return { point: { lat, lon }, radiusM: TIMELINE_RADIUS_M, areaHa: Math.round((Math.PI * TIMELINE_RADIUS_M ** 2) / 10_000), years: list, notes };
}

export async function placeTimeline(lonIn: number, latIn: number, now = new Date()): Promise<Timeline> {
  // About 110 m: neighbouring requests share one answer and cannot force a fresh read each time.
  const lon = roundCoord(lonIn, 3);
  const lat = roundCoord(latIn, 3);
  const key = `${lat},${lon}`;
  return memory.get(key, async () => {
    const db = await getDb();
    const [row] = toRows<{ payload: Timeline; computed_at: string }>(await db.execute(sql`select payload, computed_at::text from place_timelines where key = ${key}`));
    const fresh = row && now.getTime() - new Date(row.computed_at).getTime() < REFRESH_DAYS * DAY && !row.payload.notes.length;
    if (row && fresh) return row.payload;
    const kept = new Map((row?.payload.years ?? []).map((y) => [y.year, y]));
    const t = await builds.run(() => build(lon, lat, now, kept));
    if (t.years.length) {
      await db.execute(sql`
        insert into place_timelines (key, lat, lon, payload, computed_at) values (${key}, ${lat}, ${lon}, ${JSON.stringify(t)}::jsonb, now())
        on conflict (key) do update set payload = excluded.payload, computed_at = excluded.computed_at`);
    }
    return t;
  });
}
