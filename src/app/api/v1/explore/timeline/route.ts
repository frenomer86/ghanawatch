import type { NextRequest } from "next/server";
import { explorePointQuery } from "@/lib/domain/validation";
import { enforceRateLimit, handle, json, parseQuery } from "@/lib/server/http";
import { placeTimeline } from "@/lib/server/explore/timeline";

/**
 * GET /api/v1/explore/timeline?lat=&lon=
 *
 * Time machine: the ground within 1 km of a point in every dry season since 2018, measured from Sentinel-2
 * the same way each year (shares under dense vegetation, other vegetation, bare ground and open water),
 * with the clearest pass of each season for the picture. The first request for a place reads a few dozen
 * small windows of satellite imagery and can take half a minute; the answer is then kept.
 */
export const maxDuration = 120;

export const GET = handle(async (req: NextRequest) => {
  enforceRateLimit(req, "heavy");
  const q = parseQuery(req, explorePointQuery);
  const t = await placeTimeline(q.lon, q.lat);
  return json(t, { cache: t.notes.length || t.years.length < 2 ? "short" : "medium" });
});
