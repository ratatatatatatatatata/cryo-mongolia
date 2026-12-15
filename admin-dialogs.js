/* ══════════════════════════════════════════════════════════════
   In-page notices and questions for the admin.

   The browser's own alert / confirm / prompt boxes stop the whole page,
   look different on every phone and tablet, and showed raw database
   errors in English. These replace them:

     notify(message)          a notice in the corner that does not block work
     ask(question)            a question in the page; resolves true or false
     askText(question, def)   a question with a text field; resolves text or null

   Each module imports them under the old names (alert, confirm, prompt),
   so the call sites read as before; confirm and prompt are awaited.
   ══════════════════════════════════════════════════════════════ */

const FRIENDLY = [
  [/failed to fetch|networkerror|network request failed|load failed/i, "Интернэт холболт тасарсан байна. Холболтоо шалгаад дахин оролдоно уу."],
  [/jwt expired|invalid jwt|not authenticated|refresh token/i, "Нэвтрэлтийн хугацаа дууссан байна. Хуудсыг дахин ачаалж нэвтэрнэ үү."],
  [/permission denied|row-level security|not authorized|insufficient_privilege|42501/i, "Танд энэ үйлдлийг хийх эрх алга. Админд хандана уу."],
  [/duplicate key|already exists|23505/i, "Ийм бичлэг аль хэдийн бүртгэлтэй байна."],
  [/violates foreign key|23503/i, "Өөр бичлэгтэй холбоотой тул хийж чадсангүй."],
  [/null value in column|23502/i, "Заавал бөглөх талбар хоосон байна."],
  [/violates check constraint|23514|invalid input syntax/i, "Оруулсан утга буруу байна. Шалгаад дахин оруулна уу."],
  [/timeout|timed out|57014/i, "Хариу удаан байна. Түр хүлээгээд дахин оролдоно уу."],
];

/* Messages are mostly Mongolian already. Where a database or network error
   in English is appended ("Хадгалж чадсангүй: duplicate key …"), put the
   plain Mongolian explanation first and keep the original as a small note
   so it can still be reported. */
export function friendlyMessage(text) {
  const raw = String(text ?? "");
  const hit = FRIENDLY.find(([pattern]) => pattern.test(raw));
  if (!hit) return { text: raw, detail: "" };
  const cut = raw.indexOf(":");
  const lead = cut > 0 && /[Ѐ-ӿ]/.test(raw.slice(0, cut)) ? raw.slice(0, cut).trim() + ". " : "";
  return { text: lead + hit[1], detail: raw };
}

const ERROR_WORDS = /чадсангүй|алдаа|боломжгүй|буруу|эрхгүй|эрх алга|оруулна уу|сонгоно уу|байж болохгүй|давхцаж|хэтрэхгүй|олдсонгүй|error|failed/i;

let stack = null;
function host() {
  if (stack && document.body.contains(stack)) return stack;
  stack = document.createElement("div");
  stack.className = "ui-toasts";
  stack.setAttribute("aria-live", "polite");
  document.body.appendChild(stack);
  return stack;
}

export function notify(message, kind) {
  if (typeof document === "undefined" || !document.body) return;
  const { text, detail } = friendlyMessage(message);
  const tone = kind || (ERROR_WORDS.test(String(message ?? "")) ? "err" : "info");
  const box = document.createElement("div");
  box.className = "ui-toast " + tone;
  box.setAttribute("role", tone === "err" ? "alert" : "status");
  const body = document.createElement("div");
  body.className = "ui-toast-text";
  body.textContent = text;
  box.appendChild(body);
  if (detail && detail !== text) {
    const small = document.createElement("small");
    small.textContent = detail;
    box.appendChild(small);
  }
  const close = document.createElement("button");
  close.type = "button";
  close.className = "ui-toast-x";
  close.setAttribute("aria-label", "Хаах");
  close.textContent = "×";
  box.appendChild(close);
  const remove = () => box.remove();
  close.addEventListener("click", remove);
  host().appendChild(box);
  /* errors wait to be read; a plain notice goes on its own */
  setTimeout(remove, tone === "err" ? 12000 : 5000);
}

let open = null;
function question(message, { input = false, value = "", ok = "Тийм", cancel = "Цуцлах" } = {}) {
  if (typeof document === "undefined" || !document.body) return Promise.resolve(input ? null : false);
  if (open) open.finish(input ? null : false);
  return new Promise((resolve) => {
    const shade = document.createElement("div");
    shade.className = "ui-ask-shade";
    const card = document.createElement("div");
    card.className = "ui-ask";
    card.setAttribute("role", "dialog");
    card.setAttribute("aria-modal", "true");
    const text = document.createElement("p");
    text.className = "ui-ask-text";
    text.id = "uiAskText";
    text.textContent = String(message ?? "");
    card.setAttribute("aria-labelledby", text.id);
    card.appendChild(text);
    let field = null;
    if (input) {
      field = document.createElement("input");
      field.className = "ctl";
      field.id = "uiAskInput";
      field.value = value || "";
      card.appendChild(field);
    }
    const row = document.createElement("div");
    row.className = "ui-ask-actions";
    const no = document.createElement("button");
    no.type = "button";
    no.className = "btn-sm ghost";
    no.id = "uiAskNo";
    no.textContent = cancel;
    const yes = document.createElement("button");
    yes.type = "button";
    yes.id = "uiAskYes";
    const danger = !input && /устга|цуцла|хасах|БҮРЭН/i.test(text.textContent);
    yes.className = "btn-sm " + (danger ? "danger" : "primary");
    yes.textContent = ok;
    row.append(no, yes);
    card.appendChild(row);
    shade.appendChild(card);
    const before = document.activeElement;
    const finish = (result) => {
      document.removeEventListener("keydown", keys, true);
      shade.remove();
      open = null;
      if (before && typeof before.focus === "function") before.focus();
      resolve(result);
    };
    const keys = (e) => {
      if (e.key === "Escape") { e.preventDefault(); finish(input ? null : false); }
      else if (e.key === "Enter" && (!input || document.activeElement === field)) { e.preventDefault(); finish(input ? field.value : true); }
      else if (e.key === "Tab") {
        const items = [field, no, yes].filter(Boolean);
        const at = items.indexOf(document.activeElement);
        e.preventDefault();
        items[(at + (e.shiftKey ? items.length - 1 : 1)) % items.length].focus();
      }
    };
    no.addEventListener("click", () => finish(input ? null : false));
    yes.addEventListener("click", () => finish(input ? field.value : true));
    shade.addEventListener("click", (e) => { if (e.target === shade) finish(input ? null : false); });
    document.addEventListener("keydown", keys, true);
    open = { finish };
    document.body.appendChild(shade);
    (field || yes).focus();
  });
}

export const ask = (message, options) => question(message, options);
export const askText = (message, value = "", options = {}) => question(message, { ...options, input: true, value, ok: options.ok || "Хадгалах" });
