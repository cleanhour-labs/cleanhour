// LLM over x402 on Base (opencheap). It only EXPLAINS decisions already made in code; its text is data,
// never a tool choice, recipient or amount. No API-key fallback: on any failure we log "llm unavailable".
import { basescan, BaseSpendRefused, paidFetchBase } from "./base.ts";

export const LLM_URL = "https://api.opencheap.si/v1/chat/completions";
export const LLM_MODELS_URL = "https://app.opencheap.si/api/v1/models";
export const LLM_MODEL = "deepseek-v3.2";
export const LLM_MAX_UNITS = 1_000n; // 0.001 USDC per call (their flat floor at this size)
export const LLM_MAX_TOKENS = 200;
export const LLM_MAX_CHARS = 600;

export type LlmResult = { ok: true; text: string; units: bigint; tx?: string } | { ok: false; why: string };

let modelChecked: boolean | null = null;

/** Is the model listed? A wrong id 404s before the 402, so check once (paginated public list, max 10 pages). */
export async function modelListed(model = LLM_MODEL): Promise<boolean> {
  if (modelChecked !== null) return modelChecked;
  let cursor: string | null = null;
  for (let i = 0; i < 10; i++) {
    const url: string = cursor ? `${LLM_MODELS_URL}?cursor=${encodeURIComponent(cursor)}` : LLM_MODELS_URL;
    const r = await fetch(url, { signal: AbortSignal.timeout(15_000) });
    if (!r.ok) throw new Error(`models list HTTP ${r.status}`);
    const j = (await r.json()) as { data?: { id?: unknown }[]; nextCursor?: unknown };
    if (j.data?.some((m) => m.id === model)) return (modelChecked = true);
    cursor = typeof j.nextCursor === "string" ? j.nextCursor : null;
    if (!cursor) break;
  }
  return (modelChecked = false);
}

/** Clean model output for logging: plain text, one paragraph, capped. Data only. */
export function cleanText(s: unknown): string {
  return String(s ?? "")
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, LLM_MAX_CHARS);
}

export async function explain(system: string, facts: string): Promise<LlmResult> {
  try {
    if (!(await modelListed())) return { ok: false, why: `model ${LLM_MODEL} not listed` };
    const { res, units, tx } = await paidFetchBase(
      "llm:opencheap",
      LLM_URL,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          model: LLM_MODEL,
          max_tokens: LLM_MAX_TOKENS,
          messages: [
            { role: "system", content: system },
            { role: "user", content: facts },
          ],
        }),
      },
      LLM_MAX_UNITS,
    );
    if (!res.ok) return { ok: false, why: `HTTP ${res.status}` };
    const j = (await res.json()) as { choices?: { message?: { content?: unknown } }[] };
    const text = cleanText(j.choices?.[0]?.message?.content);
    if (!text) return { ok: false, why: "empty answer" };
    if (tx) console.log(`    llm paid on Base: ${basescan(tx)}`);
    return { ok: true, text, units, tx };
  } catch (e) {
    return { ok: false, why: e instanceof BaseSpendRefused ? e.message : (e as Error).message };
  }
}
