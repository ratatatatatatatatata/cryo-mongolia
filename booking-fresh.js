/* ══════════════════════════════════════════════════════════════
   Where a booking came from, who entered it, and which ones are new.

   The database stamps bookings.source (web | staff | import) and
   created_by_name when a row is inserted. Rows written before that
   migration ran are read from what they already carry: staff refs start
   with STAFF- and their note opens with «Ажилтнаар бүртгэсэн: <name>.»,
   website rows carry the customer's user_id.
   Pure functions only, so they run in Node tests as well as the page.
   ══════════════════════════════════════════════════════════════ */

export const SOURCE_LABEL = { web: "Вэб", staff: "Ажилтан", import: "Хуучин бүртгэл" };

const STAFF_NOTE = /^Ажилтнаар бүртгэсэн:\s*([^.]*)\./;

export function bookingSource(b) {
  if (b?.source) return b.source;
  if (String(b?.ref || "").startsWith("STAFF-") || STAFF_NOTE.test(b?.note || "")) return "staff";
  if (b?.user_id != null) return "web";
  return "import";
}

/* the employee who typed the booking in, or "" for website / unknown rows */
export function registrarName(b, staff = []) {
  if (b?.created_by_name) return b.created_by_name;
  if (b?.created_by_staff_id != null) {
    const person = staff.find((s) => Number(s.id) === Number(b.created_by_staff_id));
    if (person) return person.name;
  }
  const m = STAFF_NOTE.exec(b?.note || "");
  return m ? m[1].trim() : "";
}

/* the note without the automatic «Ажилтнаар бүртгэсэн: …» prefix */
export function noteText(b) {
  return String(b?.note || b?.notes || "").replace(STAFF_NOTE, "").trim();
}

const UB = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Ulaanbaatar", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
/* "2026-12-18 14:05" in Ulaanbaatar time */
export function ubStamp(iso) {
  const t = Date.parse(iso || "");
  if (!Number.isFinite(t)) return "";
  const p = Object.fromEntries(UB.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}

/* "5 мин өмнө", "3 цагийн өмнө", or the stamp for older rows */
export function ago(iso, now = Date.now()) {
  const t = Date.parse(iso || "");
  if (!Number.isFinite(t)) return "";
  const min = Math.max(0, Math.round((now - t) / 60000));
  if (min < 1) return "дөнгөж сая";
  if (min < 60) return `${min} мин өмнө`;
  if (min < 24 * 60) return `${Math.floor(min / 60)} цагийн өмнө`;
  return ubStamp(iso);
}

/* Bookings that need the desk's eye, one entry per booking group, newest entry first:
   everything entered in the last `hours`, plus website bookings still waiting
   for confirmation however old they are (unless their day has passed). */
export function freshGroups(rows, { now = Date.now(), hours = 24, today = "" } = {}) {
  const since = now - hours * 3600000;
  const groups = new Map();
  for (const b of rows || []) {
    // a deposit paid on a booking that had to be cancelled (QPay paid after the hold ran out
    // and the time was taken) stays on the strip until the desk sorts it out
    const paidButCancelled = b.status === "cancelled" && Number(b.deposit) > 0 && /АНХААР: QPay/.test(b.note || "");
    if (b.status === "cancelled" && !paidButCancelled) continue;
    const created = Date.parse(b.created_at || "");
    const source = bookingSource(b);
    const recent = Number.isFinite(created) && created >= since;
    const waiting = paidButCancelled || (source === "web" && b.status === "pending" && (!today || !b.booked_date || b.booked_date >= today));
    if (!recent && !waiting) continue;
    const key = String(b.booking_group || b.ref || b.id);
    const g = groups.get(key) || { key, rows: [], source, createdAt: b.created_at, waiting: false };
    g.rows.push(b);
    g.waiting = g.waiting || waiting;
    if (Date.parse(b.created_at || "") > Date.parse(g.createdAt || "")) g.createdAt = b.created_at;
    groups.set(key, g);
  }
  return [...groups.values()]
    .map((g) => ({ ...g, rows: g.rows.sort((a, b) => String(a.starts_at || "").localeCompare(String(b.starts_at || ""))) }))
    .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
}

/* website deposit: "paid" once QPay has paid it, "awaiting" while the QR is open, else "" */
export function depositState(b) {
  if (Number(b?.deposit) > 0 && b?.status === "cancelled") return "conflict";
  if (Number(b?.deposit) > 0) return "paid";
  if (/QPay урьдчилгаа хүлээгдэж байна/.test(b?.note || "") && b?.status === "pending") return "awaiting";
  return "";
}

/* within the last two hours: painted as «ШИНЭ» */
export const isBrandNew = (g, now = Date.now()) => now - Date.parse(g.createdAt || "") < 2 * 3600000;
