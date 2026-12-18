/* One function per model provider. Pick one with the AI_PROVIDER secret:
     claude (default) · gemini · ollama
   Each takes the same prompts and returns the model's raw JSON text, so
   switching to a model on your own computer later is a one-secret change. */
import Anthropic from "npm:@anthropic-ai/sdk@^1.22.0";
import { RESULT_SCHEMA } from "./core.js";

export type Prompts = { system: string; user: string };
export type Answer = { text: string; model: string; usage?: Record<string, unknown> };

export class ProviderError extends Error {
  constructor(message: string, readonly status = 502) { super(message); }
}

const env = (name: string, fallback = "") => Deno.env.get(name) || fallback;

async function claude({ system, user }: Prompts): Promise<Answer> {
  const apiKey = env("ANTHROPIC_API_KEY");
  if (!apiKey) throw new ProviderError("ANTHROPIC_API_KEY тохируулаагүй байна.", 500);
  const model = env("AI_MODEL", "claude-haiku-5-5");
  const client = new Anthropic({ apiKey, timeout: 20_000, maxRetries: 1 });
  try {
    const response = await client.messages.create({
      model,
      max_tokens: 2000,
      system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: user }],
      output_config: { effort: "low", format: { type: "json_schema", schema: RESULT_SCHEMA } },
    });
    if (response.stop_reason === "refusal") throw new ProviderError("Загвар энэ хүсэлтэд хариулахаас татгалзлаа.", 422);
    if (response.stop_reason === "max_tokens") throw new ProviderError("Загварын хариу дутуу тасарлаа.");
    const block = response.content.find((part) => part.type === "text");
    return { text: block && block.type === "text" ? block.text : "", model, usage: response.usage as unknown as Record<string, unknown> };
  } catch (error) {
    if (error instanceof ProviderError) throw error;
    if (error instanceof Anthropic.AuthenticationError) throw new ProviderError("Anthropic API түлхүүр буруу байна.", 500);
    if (error instanceof Anthropic.RateLimitError) throw new ProviderError("AI түр завгүй байна. Хэдэн секундийн дараа дахин оролдоно уу.", 429);
    if (error instanceof Anthropic.APIError) throw new ProviderError(`Anthropic алдаа (${error.status ?? "?"}).`);
    throw new ProviderError("AI-тай холбогдож чадсангүй.");
  }
}

async function gemini({ system, user }: Prompts): Promise<Answer> {
  const apiKey = env("GEMINI_API_KEY");
  if (!apiKey) throw new ProviderError("GEMINI_API_KEY тохируулаагүй байна.", 500);
  const model = env("AI_MODEL", "gemini-2.5-flash-lite");
  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: "user", parts: [{ text: user }] }],
      generationConfig: { responseMimeType: "application/json", maxOutputTokens: 1000 },
    }),
    signal: AbortSignal.timeout(20_000),
  }).catch(() => { throw new ProviderError("Gemini-тэй холбогдож чадсангүй."); });
  if (response.status === 429) throw new ProviderError("AI түр завгүй байна. Хэдэн секундийн дараа дахин оролдоно уу.", 429);
  if (!response.ok) throw new ProviderError(`Gemini алдаа (${response.status}).`);
  const data = await response.json();
  const text = (data?.candidates?.[0]?.content?.parts || []).map((part: { text?: string }) => part.text || "").join("");
  return { text, model, usage: data?.usageMetadata };
}

/* A model on your own machine (for example Ollama on the RTX 3070 Ti).
   OLLAMA_URL must be reachable from Supabase, e.g. through a tunnel. */
async function ollama({ system, user }: Prompts): Promise<Answer> {
  const base = env("OLLAMA_URL").replace(/\/+$/, "");
  if (!base) throw new ProviderError("OLLAMA_URL тохируулаагүй байна.", 500);
  const model = env("AI_MODEL", "qwen2.5:7b");
  const headers: Record<string, string> = { "content-type": "application/json" };
  const token = env("OLLAMA_TOKEN");
  if (token) headers.authorization = `Bearer ${token}`;
  const response = await fetch(`${base}/api/chat`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      model, stream: false, format: RESULT_SCHEMA,
      messages: [{ role: "system", content: system }, { role: "user", content: user }],
      options: { temperature: 0 },
    }),
    signal: AbortSignal.timeout(45_000),
  }).catch(() => { throw new ProviderError("Дотоод AI сервертэй холбогдож чадсангүй."); });
  if (!response.ok) throw new ProviderError(`Дотоод AI алдаа (${response.status}).`);
  const data = await response.json();
  return { text: data?.message?.content || "", model };
}

const PROVIDERS: Record<string, (prompts: Prompts) => Promise<Answer>> = { claude, gemini, ollama };

export function pickProvider(name = env("AI_PROVIDER", "claude")) {
  const provider = PROVIDERS[name.toLowerCase()];
  if (!provider) throw new ProviderError(`AI_PROVIDER «${name}» танигдсангүй (claude, gemini, ollama).`, 500);
  return provider;
}
