/* Pure helpers for the staff assistant's AI fallback.
   Shared by the Edge Function (Deno) and the Node tests, so: no imports.

   The model never touches the database. It only rewrites a staff member's
   free-form Mongolian into the short commands the rule-based assistant
   (staff-assistant.js) already understands. The admin page then runs those
   commands through the same handlers as a typed command, and every write
   still stops at the assistant's own «Хадгалах / Устгах» confirmation. */

export const MAX_TEXT = 600;
export const MAX_COMMANDS = 3;
const MAX_LIST = 60;

const cleanList = (value, limit = MAX_LIST) =>
  (Array.isArray(value) ? value : [])
    .map((item) => String(item ?? "").replace(/\s+/g, " ").trim().slice(0, 80))
    .filter(Boolean)
    .slice(0, limit);

/* what the page may send; anything else is dropped */
export function readRequest(body) {
  const text = String(body?.text ?? "").replace(/\s+/g, " ").trim();
  if (!text) return { error: "Хоосон мессеж." };
  if (text.length > MAX_TEXT) return { error: `Мессеж хэт урт байна (${MAX_TEXT} тэмдэгтээс бага бичнэ үү).` };
  const today = /^\d{4}-\d{2}-\d{2}$/.test(String(body?.today ?? "")) ? body.today : null;
  return {
    text,
    today,
    examples: cleanList(body?.examples, 80),
    services: cleanList(body?.services),
    staff: cleanList(body?.staff),
  };
}

/* The stable part goes first so providers that cache prefixes can reuse it. */
export function systemPrompt({ examples, services, staff }) {
  return [
    "Чи Cryo Mongolia эрүүл мэндийн төвийн ажилтны туслахын орчуулагч.",
    "Ажилтан чөлөөт монгол хэлээр (кирилл эсвэл латин үсгээр, алдаатай ч байж болно) юу хийхийг бичнэ.",
    "Чиний ажил: үүнийг доорх жишээн дээрх хэлбэрийн богино командууд болгон хувиргах. Систем тэр командыг өөрөө шалгаж, хадгалахын өмнө ажилтнаас баталгаа авна.",
    "",
    "Дүрэм:",
    "- Зөвхөн жишээн дээрх хэлбэрийг ашигла. Шинэ команд зохиож болохгүй.",
    "- Нэр, утас, цаг, огноо, дүнг ажилтны бичсэнээс өөрчлөхгүй, таамаглахгүй. Дутуу бол командыг дутуугаар нь бич: систем өөрөө асууна.",
    "- Огноог «өнөөдөр», «маргааш», «11/27» гэх мэтээр, цагийг «14:00» хэлбэрээр бич.",
    "- Үйлчилгээ, ажилтны нэрийг доорх жагсаалтаас яг тэр бичлэгээр нь ашигла.",
    `- Нэг мессежид хэд хэдэн хүсэлт байвал хамгийн ихдээ ${MAX_COMMANDS} команд болго.`,
    "- Хүсэлт ойлгомжгүй, эсвэл туслахын хийж чадахгүй зүйл бол commands хоосон байна, reply-д нэг өгүүлбэрээр юу дутууг монголоор асуу.",
    "- reply нь богино, эелдэг монгол өгүүлбэр. Командыг reply-д давтахгүй.",
    "",
    "Командын жишээ:",
    ...examples.map((line) => "• " + line),
    "",
    "Үйлчилгээ: " + (services.join(", ") || "—"),
    "Ажилтан: " + (staff.join(", ") || "—"),
  ].join("\n");
}

export function userPrompt({ text, today }) {
  return `${today ? `Өнөөдөр: ${today}\n` : ""}Ажилтны мессеж: ${text}`;
}

/* JSON Schema every provider is asked to fill */
export const RESULT_SCHEMA = {
  type: "object",
  properties: {
    commands: { type: "array", items: { type: "string" } },
    reply: { type: "string" },
  },
  required: ["commands", "reply"],
  additionalProperties: false,
};

/* Never trust the model's JSON: keep only short, single-line strings. */
export function readResult(raw) {
  let value = raw;
  if (typeof raw === "string") {
    const text = raw.trim().replace(/^```(?:json)?\s*|\s*```$/g, "");
    try { value = JSON.parse(text); } catch { return { commands: [], reply: "", invalid: true }; }
  }
  if (!value || typeof value !== "object") return { commands: [], reply: "", invalid: true };
  const commands = (Array.isArray(value.commands) ? value.commands : [])
    .map((line) => String(line ?? "").replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim())
    .filter((line) => line && line.length <= 200)
    .slice(0, MAX_COMMANDS);
  const reply = String(value.reply ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
  return { commands, reply };
}
