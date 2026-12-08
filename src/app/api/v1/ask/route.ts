import type { NextRequest } from "next/server";
import { z } from "zod";
import { enforceRateLimit, handle, json, parseQuery } from "@/lib/server/http";
import { answerQuestion } from "@/lib/server/ask";

/**
 * GET /api/v1/ask?q=
 *
 * Ask GhanaWatch: a question in plain words about a place in Ghana, answered from GhanaWatch's own record.
 * Returns what was understood (place, period, subjects), the answer, the findings with their figures and
 * records, and the steps taken. Every figure comes from a fixed tool reading the record.
 */
export const maxDuration = 120;
const askQuery = z.object({ q: z.string().trim().min(3).max(300) }).strict();

export const GET = handle(async (req: NextRequest) => {
  enforceRateLimit(req, "heavy");
  const { q } = parseQuery(req, askQuery);
  return json(await answerQuestion(q), { cache: "short" });
});
