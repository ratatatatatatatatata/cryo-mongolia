/* ══════════════════════════════════════════════════════════════
   Phone fields that tidy themselves.

   Staff paste numbers as "+976 9911-2233", "9911 2233" or "(976)99112233",
   and a save then failed with "8 оронтой оруулна уу". Every phone field in
   the admin (also the ones drawn later) now:
     • drops letters and stray symbols while typing (full-width digits too),
     • on leaving the field turns a Mongolian number into its plain 8 digits,
     • says under the field how many digits are still missing or extra.
   A foreign number written with its own country code (+7…, +82…) is left
   as typed apart from removing letters.
   ══════════════════════════════════════════════════════════════ */

const PHONE_FIELD = 'input[type="tel"], input[inputmode="tel"], input[id$="Phone"], input[id$="_phone"]';

export function cleanPhone(value) {
  const raw = String(value ?? "").replace(/[０-９]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 0xFF10 + 48));
  const trimmed = raw.trim();
  let digits = trimmed.replace(/\D/g, "");
  const foreign = trimmed.startsWith("+") && !digits.startsWith("976");
  if (foreign) return { value: "+" + digits, digits, foreign: true };
  /* no Mongolian number starts with 976, so a longer one carries the country code */
  if (digits.length > 8 && digits.startsWith("976")) digits = digits.slice(3);
  return { value: digits, digits, foreign: false };
}

function hintFor(input) {
  let hint = input.parentElement?.querySelector(":scope > .phone-hint");
  if (!hint && input.parentElement) {
    hint = document.createElement("small");
    hint.className = "phone-hint";
    hint.id = (input.id || "phone") + "Hint";
    hint.setAttribute("aria-live", "polite");
    input.insertAdjacentElement("afterend", hint);
    input.setAttribute("aria-describedby", [input.getAttribute("aria-describedby"), hint.id].filter(Boolean).join(" "));
  }
  return hint;
}

function describe(input) {
  const { digits, foreign } = cleanPhone(input.value);
  const hint = hintFor(input);
  if (!hint) return;
  if (!digits || foreign || digits.length === 8) { hint.textContent = ""; hint.hidden = true; return; }
  hint.hidden = false;
  hint.textContent = digits.length < 8
    ? `${digits.length} оронтой байна, ${8 - digits.length} орон дутуу.`
    : `${digits.length} оронтой байна, ${digits.length - 8} орон илүү.`;
}

export function setupPhoneInputs(root = document) {
  if (root.__phoneInputs) return;
  root.__phoneInputs = true;
  root.addEventListener("input", (e) => {
    const input = e.target;
    if (!(input instanceof HTMLInputElement) || !input.matches(PHONE_FIELD)) return;
    const before = input.value;
    /* keep digits, a leading +, and the separators people type; nothing else */
    const tidy = before
      .replace(/[０-９]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 0xFF10 + 48))
      .replace(/[^\d+\s()-]/g, "")
      .replace(/(?!^)\+/g, "");
    if (tidy !== before) {
      const at = Math.max(0, (input.selectionStart ?? tidy.length) - (before.length - tidy.length));
      input.value = tidy;
      try { input.setSelectionRange(at, at); } catch {}
    }
    describe(input);
  }, true);
  root.addEventListener("focusout", (e) => {
    const input = e.target;
    if (!(input instanceof HTMLInputElement) || !input.matches(PHONE_FIELD) || !input.value.trim()) return;
    const { value } = cleanPhone(input.value);
    if (value !== input.value) {
      input.value = value;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
    }
    describe(input);
  }, true);
}
