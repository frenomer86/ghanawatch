import type { Timeline } from "@/lib/explore/timeline";
import { TtlCache } from "./cache";
import { renderPass } from "./passes";

/**
 * The Time machine's film: one frame per dry season (the clearest pass over the spot, a 4 km square), each
 * stamped with its date, as an animated GIF that plays anywhere it is shared. Seasons whose clearest pass
 * is still mostly cloud are left out.
 */
const SIZE = 480;
const cache = new TtlCache<Buffer>(60, 24 * 3_600_000);

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export function caption(year: number, date: string, place: string): string {
  const d = new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}">
  <rect x="0" y="${SIZE - 46}" width="${SIZE}" height="46" fill="#0c3b2b" fill-opacity="0.88"/>
  <text x="14" y="${SIZE - 16}" font-family="DejaVu Sans, Arial, sans-serif" font-size="24" font-weight="700" fill="#ffffff">${year}</text>
  <text x="88" y="${SIZE - 18}" font-family="DejaVu Sans, Arial, sans-serif" font-size="13" fill="#e6efe9">${esc(d)} · ${esc(place)}</text>
  <text x="${SIZE - 12}" y="${SIZE - 18}" text-anchor="end" font-family="DejaVu Sans, Arial, sans-serif" font-size="13" font-weight="700" fill="#e2c07a">GhanaWatch</text>
  <circle cx="${SIZE / 2}" cy="${SIZE / 2}" r="${SIZE / 4}" fill="none" stroke="#ffffff" stroke-opacity="0.75" stroke-width="1.2" stroke-dasharray="5 5"/>
</svg>`;
}

export async function timelapseGif(t: Timeline): Promise<{ gif: Buffer; frames: number } | null> {
  const usable = t.years.filter((y) => y.frame);
  const key = `${t.point.lat},${t.point.lon}:${usable.map((y) => y.frame!.scene).join(",")}`;
  const sharp = (await import("sharp")).default;
  const place = `${Math.abs(t.point.lat).toFixed(3)}°${t.point.lat >= 0 ? "N" : "S"} ${Math.abs(t.point.lon).toFixed(3)}°${t.point.lon >= 0 ? "E" : "W"}`;
  let count = 0;
  const gif = await cache.get(key, async () => {
    const frames: Buffer[] = [];
    for (const y of usable) {
      const pass = await renderPass(y.frame!.scene, t.point.lon, t.point.lat).catch(() => null);
      if (!pass || pass.cloud > 0.35 || pass.nodata > 0.2) continue;
      frames.push(
        await sharp(pass.jpeg)
          .resize(SIZE, SIZE)
          .composite([{ input: Buffer.from(caption(y.year, y.frame!.date, place)) }])
          .png()
          .toBuffer(),
      );
    }
    count = frames.length;
    if (frames.length < 2) return Buffer.alloc(0);
    return sharp(frames, { join: { animated: true } })
      .gif({ delay: frames.map((_, i) => (i === frames.length - 1 ? 2200 : 900)), loop: 0, effort: 5 })
      .toBuffer();
  });
  return gif.length ? { gif, frames: count } : null;
}
