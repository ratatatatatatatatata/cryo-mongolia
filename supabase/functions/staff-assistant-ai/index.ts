/* Staff assistant AI fallback.
   POST { text, today, examples[], services[], staff[] }  →  { commands[], reply }

   Only signed-in Cryo employees may call it. The API key stays here, in the
   function's secrets, and never reaches the browser. Nothing is written to
   the database: the admin page runs the returned commands itself and asks the
   employee to confirm every save. */
import { createClient } from "npm:@supabase/supabase-js@2";
import { readRequest, readResult, systemPrompt, userPrompt } from "./core.js";
import { pickProvider, ProviderError } from "./providers.ts";

const ALLOWED_ORIGINS = (Deno.env.get("ALLOWED_ORIGINS") || "https://www.cryomongolia.mn,https://cryomongolia.mn")
  .split(",").map((origin) => origin.trim()).filter(Boolean);

function cors(request: Request) {
  const origin = request.headers.get("origin") || "";
  const allowed = ALLOWED_ORIGINS.includes(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin) || /\.vercel\.app$/.test(origin);
  return {
    "access-control-allow-origin": allowed ? origin : ALLOWED_ORIGINS[0],
    "access-control-allow-headers": "authorization, x-client-info, apikey, content-type",
    "access-control-allow-methods": "POST, OPTIONS",
    vary: "origin",
  };
}

const reply = (request: Request, status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors(request), "content-type": "application/json; charset=utf-8" } });

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: cors(request) });
  if (request.method !== "POST") return reply(request, 405, { error: "POST only" });

  const authorization = request.headers.get("authorization") || "";
  if (!authorization.startsWith("Bearer ")) return reply(request, 401, { error: "Нэвтэрнэ үү." });
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false },
  });
  const { data: employee, error: roleError } = await sb.rpc("is_cryo_employee");
  if (roleError || employee !== true) return reply(request, 403, { error: "Зөвхөн ажилтан ашиглана." });

  let body: unknown;
  try { body = await request.json(); } catch { return reply(request, 400, { error: "JSON биш байна." }); }
  const input = readRequest(body);
  if ("error" in input) return reply(request, 400, { error: input.error });

  try {
    const provider = pickProvider();
    const started = Date.now();
    const answer = await provider({ system: systemPrompt(input), user: userPrompt(input) });
    const result = readResult(answer.text);
    /* token counts only, never the staff's text, so logs hold no customer data */
    console.log(JSON.stringify({ model: answer.model, ms: Date.now() - started, usage: answer.usage, commands: result.commands.length, invalid: !!result.invalid }));
    if (result.invalid) return reply(request, 502, { error: "AI-ийн хариу уншигдсангүй. Дахин оролдоно уу." });
    return reply(request, 200, { commands: result.commands, reply: result.reply });
  } catch (error) {
    if (error instanceof ProviderError) return reply(request, error.status, { error: error.message });
    console.error(error);
    return reply(request, 500, { error: "Тодорхойгүй алдаа гарлаа." });
  }
});
