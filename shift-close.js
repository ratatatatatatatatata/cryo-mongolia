/* ══════════════════════════════════════════════════════════════
   End of shift: one screen with what came in today and how.

   At closing, staff added up cash, Khan, Golomt and the rest by hand
   from the sales list. This totals today's recorded sales per payment
   method, shows how many of today's visits are still unpaid, and checks
   the cash counted in the drawer against the cash recorded. Nothing is
   written to the database; the summary can be printed or copied.
   ══════════════════════════════════════════════════════════════ */

export const SHIFT_METHODS = [
  ["cash", "Бэлэн"],
  ["khan", "Хаан банк"],
  ["golomt", "Голомт банк"],
  ["invoice", "Нэхэмжлэх"],
  ["barter", "Бартер"],
  ["gift_card", "Бэлгийн карт"],
  ["internal_amount", "Дотоод хэрэглээ"],
];

const num = (value) => Number(value) || 0;

/* pure, so it can be tested without a page */
export function summarizeShift(sales, bookings, day) {
  const rows = (sales || []).filter((row) => row.sale_date === day && !row.archived_at);
  const methods = SHIFT_METHODS.map(([key, label]) => ({ key, label, amount: rows.reduce((sum, row) => sum + num(row[key]), 0) }));
  const refund = rows.reduce((sum, row) => sum + num(row.refund), 0);
  const total = rows.reduce((sum, row) => sum + num(row.total), 0);
  const visits = (bookings || []).filter((b) => b.booked_date === day && b.status !== "cancelled");
  const unpaid = visits.filter((b) => b.payment_status !== "paid" && b.booking_kind !== "package" && b.booking_kind !== "internal");
  return { day, count: rows.length, methods, refund, total, visits: visits.length, unpaid };
}

export function cashDifference(summary, counted) {
  if (counted === "" || counted == null || Number.isNaN(Number(counted))) return null;
  const recorded = summary.methods.find((m) => m.key === "cash")?.amount || 0;
  return Number(counted) - recorded;
}

export function shiftText(summary, { staff = "", counted = "" } = {}, money) {
  const lines = [`Ээлжийн хаалт · ${summary.day}${staff ? " · " + staff : ""}`];
  summary.methods.filter((m) => m.amount).forEach((m) => lines.push(`${m.label}: ${money(m.amount)}`));
  if (summary.refund) lines.push(`Буцаалт: ${money(summary.refund)}`);
  lines.push(`Нийт: ${money(summary.total)} (${summary.count} бичилт)`);
  lines.push(`Өнөөдрийн цаг: ${summary.visits}, төлбөр хүлээгдэж буй: ${summary.unpaid.length}`);
  const diff = cashDifference(summary, counted);
  if (diff != null) lines.push(`Кассанд тоолсон бэлэн: ${money(Number(counted))} · зөрүү: ${diff === 0 ? "байхгүй" : (diff > 0 ? "+" : "−") + money(Math.abs(diff))}`);
  return lines.join("\n");
}

export function setupShiftClose({ getSales, getBookings, today, money, staffName }) {
  const open = document.getElementById("shiftCloseOpen");
  const panel = document.getElementById("shiftClosePanel");
  if (!open || !panel || open.dataset.wired) return;
  open.dataset.wired = "1";

  const render = () => {
    const summary = summarizeShift(getSales(), getBookings(), today());
    const counted = panel.querySelector("#shiftCounted")?.value ?? "";
    const rows = summary.methods.map((m) => `<tr${m.amount ? "" : ' class="zero"'}><td>${m.label}</td><td class="num">${money(m.amount)}</td></tr>`).join("");
    const unpaid = summary.unpaid.slice(0, 8).map((b) =>
      `<li>${String(b.booked_time || "").slice(0, 5)} · ${escapeHtml(b.customer_name || "—")} · ${escapeHtml(b.service || "")}</li>`).join("");
    panel.innerHTML = `
      <div class="panel-head"><div class="panel-title">Ээлжийн хаалт · ${summary.day}${staffName() ? " · " + escapeHtml(staffName()) : ""}</div>
        <button class="btn-sm ghost" type="button" id="shiftCloseHide">Хаах</button></div>
      <table class="shift-table"><tbody>${rows}
        ${summary.refund ? `<tr><td>Буцаалт</td><td class="num">−${money(summary.refund)}</td></tr>` : ""}
        <tr class="total"><td>Нийт (${summary.count} бичилт)</td><td class="num">${money(summary.total)}</td></tr></tbody></table>
      <div class="field shift-count"><label for="shiftCounted">Кассанд тоолсон бэлэн мөнгө</label>
        <input class="ctl" id="shiftCounted" inputmode="numeric" autocomplete="off" value="${escapeHtml(counted)}" placeholder="Жишээ: 250000"></div>
      <p class="shift-diff" id="shiftDiff" role="status"></p>
      <p class="page-sub">Өнөөдрийн цаг: ${summary.visits}. Төлбөр хүлээгдэж буй: <b>${summary.unpaid.length}</b>.</p>
      ${unpaid ? `<ul class="shift-unpaid">${unpaid}</ul>` : ""}
      <div class="form-actions"><button class="btn-sm primary" type="button" id="shiftPrint">Хэвлэх</button>
        <button class="btn-sm ghost" type="button" id="shiftCopy">Хуулах</button></div>`;
    const showDiff = () => {
      const value = panel.querySelector("#shiftCounted").value.replace(/[^\d]/g, "");
      const diff = cashDifference(summary, value);
      const out = panel.querySelector("#shiftDiff");
      out.className = "shift-diff" + (diff == null ? "" : diff === 0 ? " ok" : " warn");
      out.textContent = diff == null ? "" : diff === 0 ? "Бэлэн мөнгө бүртгэлтэй таарч байна."
        : diff > 0 ? `Бүртгэлээс ${money(diff)} илүү байна.` : `Бүртгэлээс ${money(-diff)} дутуу байна.`;
    };
    panel.querySelector("#shiftCounted").addEventListener("input", showDiff);
    showDiff();
    panel.querySelector("#shiftCloseHide").onclick = () => { panel.hidden = true; open.setAttribute("aria-expanded", "false"); };
    panel.querySelector("#shiftPrint").onclick = () => { document.body.classList.add("printing-shift"); window.print(); document.body.classList.remove("printing-shift"); };
    panel.querySelector("#shiftCopy").onclick = async () => {
      const text = shiftText(summary, { staff: staffName(), counted: panel.querySelector("#shiftCounted").value.replace(/[^\d]/g, "") }, money);
      try { await navigator.clipboard.writeText(text); panel.querySelector("#shiftDiff").textContent = "Хураангуйг хууллаа."; }
      catch { panel.querySelector("#shiftDiff").textContent = text; }
    };
  };

  open.addEventListener("click", () => {
    const show = panel.hidden;
    panel.hidden = !show;
    open.setAttribute("aria-expanded", String(show));
    if (show) { render(); panel.scrollIntoView?.({ block: "start", behavior: "smooth" }); }
  });
  window.addEventListener("cryo:sales-changed", () => { if (!panel.hidden) render(); });
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}
