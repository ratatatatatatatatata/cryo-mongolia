/* ══════════════════════════════════════════════════════════════
   Ажилчдын өдөр тутмын checklist.

   Staff tick today's jobs, with who did it, when and a note. Admins
   keep the list of jobs (title, shift, responsible employee), may
   correct any past day, and see how each earlier day went.
   Tables: checklist_items, checklist_marks; writes to marks only go
   through the checklist_mark() function.
   ══════════════════════════════════════════════════════════════ */

export const SHIFT_LABEL = { morning: "Өглөө", evening: "Орой", any: "Өдөржин" };
const SHIFT_ORDER = ["morning", "any", "evening"];

const ubDay = (offset = 0) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ulaanbaatar" })
  .format(new Date(Date.now() + offset * 86400000));
const ubTime = (iso) => iso ? new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Ulaanbaatar", hour: "2-digit", minute: "2-digit" }).format(new Date(iso)) : "";

/* pure: the jobs that count on `day` — active ones that existed by then, plus any job marked that day */
export function itemsForDay(items, marks, day) {
  const marked = new Set((marks || []).filter((m) => m.work_date === day).map((m) => Number(m.item_id)));
  return (items || []).filter((i) => marked.has(Number(i.id)) || (i.active && String(i.created_at || "").slice(0, 10) <= day));
}

/* pure: one row per job for `day`, in shift then list order, with its mark */
export function checklistDay(items, marks, day) {
  const byItem = new Map((marks || []).filter((m) => m.work_date === day).map((m) => [Number(m.item_id), m]));
  return itemsForDay(items, marks, day)
    .map((item) => ({ item, mark: byItem.get(Number(item.id)) || null }))
    .sort((a, b) => SHIFT_ORDER.indexOf(a.item.shift || "any") - SHIFT_ORDER.indexOf(b.item.shift || "any")
      || Number(a.item.sort || 0) - Number(b.item.sort || 0) || Number(a.item.id) - Number(b.item.id));
}

/* pure: done / total per day, newest day first */
export function checklistHistory(items, marks, days) {
  return days.map((day) => {
    const rows = checklistDay(items, marks, day);
    const done = rows.filter((r) => r.mark?.done);
    return { day, total: rows.length, done: done.length, pct: rows.length ? Math.round((done.length / rows.length) * 100) : 0,
      missed: rows.filter((r) => !r.mark?.done).map((r) => r.item.title) };
  });
}

export function setupChecklist({ sb, isAdmin, employee, staff, alert, confirm, onEmployeeNeeded }) {
  const $ = (id) => document.getElementById(id);
  const state = { items: [], marks: [], day: ubDay(), loaded: false, busy: false };
  const mk = (tag, cls, text) => { const el = document.createElement(tag); if (cls) el.className = cls; if (text != null) el.textContent = text; return el; };
  const staffName = (id) => staff().find((s) => Number(s.id) === Number(id))?.name || "";

  async function load() {
    const from = ubDay(-30);
    const [items, marks] = await Promise.all([
      sb.from("checklist_items").select("*").order("sort", { ascending: true }).order("id", { ascending: true }),
      sb.from("checklist_marks").select("*").gte("work_date", from).order("work_date", { ascending: false }),
    ]);
    const error = items.error || marks.error;
    if (error) {
      $("ckStatus").textContent = /does not exist|schema cache/i.test(error.message || "")
        ? "Checklist-ийн хүснэгт өгөгдлийн санд үүсээгүй байна. Админ migration-ийг ажиллуулна уу."
        : "Checklist-ийг уншиж чадсангүй: " + error.message;
      return;
    }
    state.items = items.data || []; state.marks = marks.data || []; state.loaded = true;
    $("ckStatus").textContent = "";
    render();
  }

  async function mark(item, done, note) {
    const person = employee();
    if (!isAdmin() && !person) { onEmployeeNeeded?.(); return alert("Ажилтны нэрээ сонгоно уу."); }
    const { data, error } = await sb.rpc("checklist_mark", { p_item_id: item.id, p_date: state.day, p_done: done, p_note: note || null, p_staff_id: person?.id || null });
    if (error) { alert("Хадгалж чадсангүй: " + error.message); return false; }
    state.marks = [data, ...state.marks.filter((m) => !(Number(m.item_id) === Number(item.id) && m.work_date === state.day))];
    render();
    return true;
  }

  function renderDay() {
    const today = ubDay(), admin = isAdmin(), host = $("ckList");
    const editable = admin ? state.day <= today : state.day === today;
    const rows = checklistDay(state.items, state.marks, state.day);
    const done = rows.filter((r) => r.mark?.done).length;
    $("ckProgress").textContent = rows.length ? `${done} / ${rows.length} хийсэн · ${Math.round((done / rows.length) * 100)}%` : "";
    $("ckProgressBar").style.width = rows.length ? `${(done / rows.length) * 100}%` : "0";
    host.replaceChildren();
    if (!rows.length) {
      host.append(mk("div", "empty", admin ? "Ажлын жагсаалт хоосон. Доороос ажил нэмнэ үү." : "Энэ өдөр хийх ажил бүртгэгдээгүй байна."));
      return;
    }
    let shift = null;
    for (const { item, mark: m } of rows) {
      if (item.shift !== shift) { shift = item.shift; host.append(mk("div", "ck-shift", SHIFT_LABEL[shift] || shift)); }
      const row = mk("div", "ck-row" + (m?.done ? " done" : ""));
      const box = document.createElement("input"); box.type = "checkbox"; box.checked = !!m?.done; box.disabled = !editable;
      box.setAttribute("aria-label", item.title);
      const body = mk("div", "ck-body");
      body.append(mk("div", "ck-title", item.title));
      if (item.details) body.append(mk("div", "ck-details", item.details));
      const meta = [];
      if (item.staff_id) meta.push("Хариуцагч: " + (staffName(item.staff_id) || "—"));
      meta.push(m?.done ? `Хийсэн ${ubTime(m.done_at)} · ${m.staff_name || ""}` : m ? `Хийгээгүй · ${m.staff_name || ""} ${ubTime(m.updated_at)}` : "Хийгээгүй");
      if (!item.active) meta.push("жагсаалтаас хасагдсан");
      body.append(mk("div", "ck-meta", meta.join(" · ")));
      const note = document.createElement("input"); note.className = "ctl sm ck-note"; note.placeholder = "Тайлбар, тэмдэглэл";
      note.maxLength = 1000; note.value = m?.note || ""; note.disabled = !editable; note.setAttribute("aria-label", `Тэмдэглэл: ${item.title}`);
      box.addEventListener("change", async () => {
        box.disabled = true;
        const ok = await mark(item, box.checked, note.value.trim());
        if (!ok) box.checked = !box.checked;
        box.disabled = !editable;
      });
      note.addEventListener("change", () => { if (note.value.trim() !== (m?.note || "")) mark(item, box.checked, note.value.trim()); });
      body.append(note);
      row.append(box, body);
      host.append(row);
    }
  }

  function renderHistory() {
    const days = Array.from({ length: 14 }, (_, i) => ubDay(-i));
    const body = $("ckHistory"); body.replaceChildren();
    for (const h of checklistHistory(state.items, state.marks, days)) {
      const tr = document.createElement("tr");
      if (h.day === state.day) tr.className = "ck-current";
      const dayCell = mk("td", "t-mono");
      const link = mk("button", "btn-sm ghost", h.day); link.type = "button";
      link.disabled = !isAdmin();
      link.onclick = () => { state.day = h.day; $("ckDate").value = h.day; render(); };
      dayCell.append(link);
      tr.append(dayCell, mk("td", "t-mono", h.total ? `${h.done} / ${h.total}` : "—"), mk("td", "t-mono", h.total ? h.pct + "%" : "—"),
        mk("td", "record-note", h.missed.length ? h.missed.join(", ") : h.total ? "Бүгд хийгдсэн" : ""));
      body.append(tr);
    }
  }

  function renderItems() {
    const admin = isAdmin();
    $("ckManage").hidden = !admin;
    if (!admin) return;
    const body = $("ckItems"); body.replaceChildren();
    const sel = $("ckItemStaff"), keep = sel.value;
    sel.replaceChildren(new Option("Хариуцагчгүй", ""), ...staff().filter((s) => s.active).map((s) => new Option(s.name, String(s.id))));
    sel.value = keep;
    for (const item of [...state.items].sort((a, b) => Number(b.active) - Number(a.active) || Number(a.sort) - Number(b.sort) || a.id - b.id)) {
      const tr = document.createElement("tr");
      if (!item.active) tr.style.opacity = ".55";
      tr.append(mk("td", "t-strong", item.title), mk("td", "", SHIFT_LABEL[item.shift] || item.shift), mk("td", "", staffName(item.staff_id) || "—"), mk("td", "t-mono", String(item.sort ?? 0)));
      const act = mk("td");
      const edit = mk("button", "btn-sm ghost", "Засах"); edit.type = "button"; edit.onclick = () => fillForm(item);
      const toggle = mk("button", "btn-sm ghost", item.active ? "Хасах" : "Сэргээх"); toggle.type = "button";
      toggle.onclick = async () => {
        if (item.active && !(await confirm(`«${item.title}»-г өдөр тутмын жагсаалтаас хасах уу? Өмнөх түүх хадгалагдана.`))) return;
        const { error } = await sb.from("checklist_items").update({ active: !item.active }).eq("id", item.id);
        if (error) return alert("Хадгалж чадсангүй: " + error.message);
        item.active = !item.active; render();
      };
      act.append(edit, toggle); tr.append(act); body.append(tr);
    }
  }

  function fillForm(item = null) {
    $("ckItemId").value = item?.id || "";
    $("ckItemTitle").value = item?.title || "";
    $("ckItemDetails").value = item?.details || "";
    $("ckItemShift").value = item?.shift || "any";
    $("ckItemStaff").value = item?.staff_id ? String(item.staff_id) : "";
    $("ckItemSort").value = item?.sort ?? (state.items.length + 1);
    $("ckItemSave").textContent = item ? "Хадгалах" : "Ажил нэмэх";
    $("ckItemCancel").hidden = !item;
    if (item) $("ckItemTitle").focus();
  }

  async function saveItem() {
    const id = Number($("ckItemId").value) || null, title = $("ckItemTitle").value.trim();
    if (!title) return alert("Ажлын нэрийг бичнэ үү.");
    const row = { title, details: $("ckItemDetails").value.trim() || null, shift: $("ckItemShift").value,
      staff_id: Number($("ckItemStaff").value) || null, sort: Number($("ckItemSort").value) || 0 };
    const button = $("ckItemSave"); button.disabled = true;
    const res = id ? await sb.from("checklist_items").update(row).eq("id", id).select().single()
      : await sb.from("checklist_items").insert(row).select().single();
    button.disabled = false;
    if (res.error) return alert("Хадгалж чадсангүй: " + res.error.message);
    state.items = [res.data, ...state.items.filter((i) => Number(i.id) !== Number(res.data.id))];
    fillForm(); render();
  }

  function render() {
    if (!state.loaded) return;
    const admin = isAdmin(), today = ubDay(), date = $("ckDate");
    date.max = today; date.min = admin ? "" : today; date.disabled = !admin;
    if (!admin) state.day = today;
    date.value = state.day;
    $("ckDayNote").textContent = state.day === today ? "Өнөөдөр" : admin ? "Өмнөх өдрийг засаж байна" : "";
    renderDay(); renderHistory(); renderItems();
  }

  $("ckDate").addEventListener("change", () => { state.day = $("ckDate").value || ubDay(); render(); });
  $("ckRefresh").addEventListener("click", load);
  $("ckItemSave").addEventListener("click", saveItem);
  $("ckItemCancel").addEventListener("click", () => fillForm());
  fillForm();
  return { load, render };
}
