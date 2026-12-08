import type { NextRequest } from "next/server";
import { explorePointQuery } from "@/lib/domain/validation";
import { enforceRateLimit, handle, HttpError, parseQuery } from "@/lib/server/http";
import { timelapseGif } from "@/lib/server/explore/timelapse";
import { placeTimeline } from "@/lib/server/explore/timeline";

/**
 * GET /api/v1/explore/timelapse?lat=&lon=
 *
 * The Time machine's film of a place as an animated GIF: the clearest Sentinel-2 pass of each dry season
 * since 2018, dated. Made for sharing.
 */
export const maxDuration = 120;

export const GET = handle(async (req: NextRequest) => {
  enforceRateLimit(req, "heavy");
  const q = parseQuery(req, explorePointQuery);
  const t = await placeTimeline(q.lon, q.lat);
  const film = await timelapseGif(t);
  if (!film) throw new HttpError(404, "There are not yet two clear dry-season pictures of this place");
  return new Response(new Uint8Array(film.gif), {
    headers: {
      "content-type": "image/gif",
      "cache-control": "public, max-age=86400",
      "content-disposition": `inline; filename="ghanawatch-${t.point.lat}_${t.point.lon}.gif"`,
      "x-content-type-options": "nosniff",
    },
  });
});
