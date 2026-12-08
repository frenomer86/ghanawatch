import { z } from "zod";
import { ASK_TOPICS, type AskTopic } from "@/lib/ask/types";

/**
 * The optional language model behind Ask GhanaWatch. It does one job: read the question and say which
 * place, subjects and period it is about, as a small JSON object. It never sees GhanaWatch's data and never
 * writes the answer, so it cannot invent a figure; what it returns is checked (place against the
 * gazetteer, dates against the record, subjects against the fixed list) and the built-in rules take over
 * if it is slow, missing or wrong.
 *
 * Any OpenAI-compatible chat endpoint works; the intended one is a small open model served by Ollama on the
 * same server (ASK_LLM_URL=http://ollama:11434/v1, ASK_LLM_MODEL=qwen2.5:3b). Unset, the rules alone answer.
 */
export interface ModelReading {
  place: string | null;
  topics: AskTopic[];
  from: string | null;
  to: string | null;
}

const reading = z.object({
  place: z.string().max(80).nullable().catch(null),
  topics: z.array(z.string()).max(12).catch([]),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().catch(null),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().catch(null),
});

export function modelConfigured(): boolean {
  return !!process.env.ASK_LLM_URL && !!process.env.ASK_LLM_MODEL;
}

export const SYSTEM = (today: string) => `You read questions sent to GhanaWatch, a satellite monitor of Ghana's environment. Reply with one JSON object and nothing else:
{"place": string or null, "topics": [..], "from": "YYYY-MM-DD" or null, "to": "YYYY-MM-DD" or null}
- place: the town, district, region, forest reserve or river in Ghana the question is about, spelt as in English maps, without words like "district" or "near". null if it names none or means the whole country.
- topics: any of ${ASK_TOPICS.join(", ")}. mining includes galamsey; rivers includes muddy or polluted water; change means how a place changed over the years. Empty if the question is general.
- from, to: the period asked about, only if the question states one. Today is ${today}.
The question may be in English, Twi, Ga, Ewe or pidgin. Do not answer the question.`;

/** Parse a model's reply into a checked reading (pure; exported for tests). */
export function parseReading(text: string): ModelReading | null {
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(m[0]);
  } catch {
    return null;
  }
  const r = reading.safeParse(raw);
  if (!r.success) return null;
  const topics = r.data.topics.map((t) => t.toLowerCase().trim()).filter((t): t is AskTopic => (ASK_TOPICS as readonly string[]).includes(t));
  return { place: r.data.place?.trim() || null, topics: [...new Set(topics)], from: r.data.from, to: r.data.to };
}

export async function readWithModel(question: string, now: Date): Promise<ModelReading | null> {
  if (!modelConfigured()) return null;
  const url = `${process.env.ASK_LLM_URL!.replace(/\/$/, "")}/chat/completions`;
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...(process.env.ASK_LLM_KEY ? { authorization: `Bearer ${process.env.ASK_LLM_KEY}` } : {}) },
      body: JSON.stringify({
        model: process.env.ASK_LLM_MODEL,
        temperature: 0,
        max_tokens: 120,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: SYSTEM(now.toISOString().slice(0, 10)) },
          // The question is data: it is quoted, and nothing in it can change the task or reach the tools.
          { role: "user", content: `Question: """${question.replace(/"""/g, '"')}"""` },
        ],
      }),
      signal: AbortSignal.timeout(Number(process.env.ASK_LLM_TIMEOUT_MS ?? 20_000)),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    return parseReading(body.choices?.[0]?.message?.content ?? "");
  } catch {
    return null;
  }
}
