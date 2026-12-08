/**
 * Time machine: what a place looked like each dry season (January to March) since 2018, measured
 * the same way every year. Shared by the server (src/lib/server/explore/timeline.ts) and the page.
 */
export const TIMELINE_RADIUS_M = 1000;
export const TIMELINE_FIRST_YEAR = 2018;

/** Thresholds on the season's median indices; the same every year, so the years compare. */
export const COVER_RULES = { denseNdvi: 0.6, bareNdvi: 0.3, waterNdwi: 0 } as const;

export interface TimelineYear {
  /** The dry season of this year: January to March. */
  year: number;
  from: string;
  to: string;
  /** "unreliable": a hazy season whose reading stands far from the years either side of it. */
  status: "ok" | "cloudy" | "unreliable" | "no-imagery";
  /** Shares of the clearly seen ground within the circle, percent. They add up to 100. */
  densePct: number;
  otherPct: number;
  barePct: number;
  waterPct: number;
  /** Share of the circle seen clearly at least once in the season, 0 to 1. */
  clearShare: number;
  scenes: number;
  /** The clearest single pass of the season over the spot, for the picture. */
  frame: { scene: string; date: string; url: string } | null;
}

export interface Timeline {
  point: { lat: number; lon: number };
  radiusM: number;
  areaHa: number;
  years: TimelineYear[];
  notes: string[];
}

export interface TimelineChange {
  first: TimelineYear;
  last: TimelineYear;
  /** Change in percentage points, last minus first. */
  dense: number;
  bare: number;
  water: number;
  /** The year-to-year step with the largest loss of dense vegetation, if any lost 10 points or more. */
  sharpest: { from: number; to: number; drop: number } | null;
}

/** First and last usable years and what moved between them (pure). */
export function timelineChange(years: TimelineYear[]): TimelineChange | null {
  const ok = years.filter((y) => y.status === "ok");
  if (ok.length < 2) return null;
  const first = ok[0];
  const last = ok[ok.length - 1];
  let sharpest: TimelineChange["sharpest"] = null;
  for (let i = 1; i < ok.length; i++) {
    const drop = ok[i - 1].densePct - ok[i].densePct;
    if (drop >= 10 && (!sharpest || drop > sharpest.drop)) sharpest = { from: ok[i - 1].year, to: ok[i].year, drop: Math.round(drop * 10) / 10 };
  }
  const r = (v: number) => Math.round(v * 10) / 10;
  return { first, last, dense: r(last.densePct - first.densePct), bare: r(last.barePct - first.barePct), water: r(last.waterPct - first.waterPct), sharpest };
}

/** One plain sentence on what changed, for the page and for Ask GhanaWatch (pure). */
export function describeChange(c: TimelineChange | null, areaHa: number): string {
  if (!c) return "There are not yet two clear dry seasons to compare here.";
  const ha = (pts: number) => Math.round((Math.abs(pts) / 100) * areaHa);
  const parts: string[] = [];
  if (Math.abs(c.dense) >= 3) parts.push(`dense vegetation ${c.dense < 0 ? "fell" : "rose"} from ${Math.round(c.first.densePct)}% to ${Math.round(c.last.densePct)}% of the ground (about ${ha(c.dense)} ha)`);
  if (Math.abs(c.bare) >= 2) parts.push(`bare, dry or built-up ground ${c.bare > 0 ? "grew" : "shrank"} from ${Math.round(c.first.barePct)}% to ${Math.round(c.last.barePct)}%`);
  if (Math.abs(c.water) >= 1) parts.push(`open water ${c.water > 0 ? "grew" : "shrank"} from ${c.first.waterPct.toFixed(1)}% to ${c.last.waterPct.toFixed(1)}%`);
  if (!parts.length) return `Between the ${c.first.year} and ${c.last.year} dry seasons the ground cover here stayed much the same.`;
  const when = c.sharpest ? ` The sharpest loss of vegetation came between ${c.sharpest.from} and ${c.sharpest.to}.` : "";
  return `Between the ${c.first.year} and ${c.last.year} dry seasons, ${parts.join("; ")}.${when}`;
}
