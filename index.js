/* ═══════════════════════════════════════
   CRYO MONGOLIA — script.js
   Warm Light Theme
═══════════════════════════════════════ */

/* ── NAV scroll ── */
window.addEventListener("scroll", () => {
  document.getElementById("navbar").classList.toggle("scrolled", scrollY > 50);
});

/* ── Counter animation ── */
(function initCounters() {
  const counterObs = new IntersectionObserver(
    (entries) => {
      if (!entries[0].isIntersecting) return;
      document.querySelectorAll(".stat-num[data-target]").forEach((el) => {
        const target = +el.dataset.target;
        const unit = el.querySelector(".stat-unit")?.outerHTML || "";
        let cur = 0;
        const step = target / 55;
        const t = setInterval(() => {
          cur = Math.min(cur + step, target);
          el.innerHTML = Math.floor(cur) + unit;
          if (cur >= target) clearInterval(t);
        }, 18);
      });
      counterObs.disconnect();
    },
    { threshold: 0.25 },
  );

  const statsSection = document.querySelector(".stats");
  if (statsSection) counterObs.observe(statsSection);
})();

/* ── Treatments filter ── */
function filterTreatments(cat, btn) {
  document
    .querySelectorAll(".tab-btn")
    .forEach((b) => b.classList.remove("active"));
  btn.classList.add("active");
  document.querySelectorAll(".treatment-card").forEach((c) => {
    c.classList.toggle("active-card", cat === "all" || c.dataset.cat === cat);
  });
}

/* ── Mobile menu ── */
function toggleMenu() {
  const menu = document.getElementById("mobileMenu");
  const burger = document.getElementById("hamburger");
  const isOpen = menu.classList.toggle("open");
  burger?.setAttribute("aria-expanded", String(isOpen));
  burger?.setAttribute("aria-label", isOpen ? "Цэс хаах" : "Цэс нээх");
  document.body.style.overflow = isOpen ? "hidden" : "";
  if (burger) {
    const spans = burger.querySelectorAll("span");
    if (isOpen) {
      spans[0].style.transform = "rotate(45deg) translate(5px, 5px)";
      spans[1].style.opacity = "0";
      spans[2].style.transform = "rotate(-45deg) translate(5px, -5px)";
    } else {
      spans.forEach((s) => {
        s.style.transform = "";
        s.style.opacity = "";
      });
    }
  }
}

/* ════════════════════════════════════════
   BOOKING SYSTEM
════════════════════════════════════════ */

const SLOT_STEP_MINUTES = 30;
const OPEN_MINUTES = 9 * 60;
const CLOSE_MINUTES = 21 * 60;
const FIRST_BOOKING_FEE = 100000; // first booking only; same as private.membership_fee()
const WD = ["Ням", "Дав", "Мяг", "Лха", "Пүр", "Баа", "Бям"];
// Used when the database cannot be reached for the list (labels only; booking still needs it).
const WEB_CATEGORIES = [
  { key: "devices", label: "Тоног төхөөрөмжийн үйлчилгээ", description: "Cryo, Red light, хүчилтөрөгч, Normatec г.м.", service_slug: "web-devices", deposit: 100000 },
  { key: "massage", label: "Бариа засал", description: "Бариа, массажийн төрлийг газар дээр нь сонгоно.", service_slug: "massage", deposit: 100000 },
  { key: "beauty", label: "Гоо сайхны үйлчилгээ", description: "Нүүр арчилгаа, вакс г.м.", service_slug: "facial", deposit: 100000 },
];

let bk = { category: null, categories: [], service: null, dateKey: "", time: "", blocks: [], hold: null };
let dateOffset = 0;
const DATE_SHOW = 7;
let qrInterval = null;
let pollTimer = null;
let availabilityUnsubscribe = null;

function dateFromOffset(n) {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + n);
  return d;
}
function fmtKey(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
function slotIso(dateKey, time) {
  return `${dateKey}T${time}:00+08:00`;
}
const moneyMn = (n) => "₮" + Number(n || 0).toLocaleString("en-US");

async function loadBookingSetup() {
  bk.categories = WEB_CATEGORIES.map((c) => ({ ...c }));
  if (window.cryoData?.ready) {
    const [cats, services] = await Promise.all([window.cryoData.getWebCategories(), window.cryoData.getBookableServices()]);
    if (!cats?.error && cats?.data?.length) bk.categories = cats.data;
    const bySlug = new Map((services?.data || []).map((s) => [s.slug, s]));
    bk.categories = bk.categories.map((c) => ({ ...c, service: bySlug.get(c.service_slug) || null })).filter((c) => c.service);
  }
  renderCategories();
}

function renderCategories() {
  const host = document.getElementById("webCategories");
  if (!host) return;
  host.replaceChildren();
  if (!bk.categories.length) {
    host.innerHTML = '<div class="empty" style="padding:14px">Захиалгын системтэй холбогдож чадсангүй. Утсаар холбогдоно уу.</div>';
    return;
  }
  for (const c of bk.categories) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "web-cat" + (bk.category?.key === c.key ? " selected" : "");
    b.setAttribute("role", "radio");
    b.setAttribute("aria-checked", String(bk.category?.key === c.key));
    const t = document.createElement("b"); t.textContent = c.label;
    const d = document.createElement("span"); d.textContent = c.description || "";
    b.append(t, d);
    b.onclick = () => pickCategory(c.key);
    host.appendChild(b);
  }
}

async function pickCategory(key) {
  bk.category = bk.categories.find((c) => c.key === key) || null;
  bk.service = bk.category?.service || null;
  bk.time = "";
  renderCategories();
  await refreshAvailability();
}

async function refreshAvailability() {
  bk.blocks = [];
  if (bk.service && bk.dateKey && window.cryoData?.ready) {
    const res = await window.cryoData.getBookingBlocks(bk.service.id, bk.dateKey);
    if (!res?.error) bk.blocks = res.data || [];
  }
  buildTimeGrid();
}

function buildDateTabs() {
  const tabs = document.getElementById("dateTabs");
  if (!tabs) return;
  tabs.innerHTML = "";
  for (let i = 0; i < DATE_SHOW; i++) {
    const d = dateFromOffset(dateOffset + i);
    const key = fmtKey(d);
    const tab = document.createElement("div");
    tab.className = "date-tab" + (key === bk.dateKey ? " selected" : "");
    tab.innerHTML =
      `<div class="dt-wd">${WD[d.getDay()]}</div>` +
      `<div class="dt-d">${d.getDate()}</div>` +
      `<div class="dt-m">${d.getMonth() + 1}-р</div>`;
    tab.onclick = () => pickDate(key, tab);
    tabs.appendChild(tab);
  }
  const prevBtn = document.getElementById("datePrevBtn");
  if (prevBtn) prevBtn.disabled = dateOffset === 0;
}

function shiftDates(dir) {
  dateOffset = Math.max(0, dateOffset + dir * DATE_SHOW);
  buildDateTabs();
}

async function pickDate(key, el) {
  bk.dateKey = key;
  bk.time = "";
  document.querySelectorAll(".date-tab").forEach((t) => t.classList.remove("selected"));
  el.classList.add("selected");
  await refreshAvailability();
}

function isUnavailable(start, finishWithBuffer) {
  if (start < Date.now() + 15 * 60000) return true;
  return bk.blocks.some((block) => {
    const occupiedStart = new Date(block.starts_at).getTime();
    const occupiedEnd = new Date(block.blocked_until || block.ends_at).getTime();
    return start < occupiedEnd && finishWithBuffer > occupiedStart;
  });
}

function buildTimeGrid() {
  const grid = document.getElementById("timeGrid");
  if (!grid) return;
  grid.innerHTML = "";
  const service = bk.service;
  if (!service || !bk.dateKey) {
    grid.innerHTML = '<div class="empty" style="grid-column:1/-1;padding:18px">Үйлчилгээний төрөл болон өдрөө сонгоно уу.</div>';
    return;
  }
  const duration = Number(service.duration_minutes) || 60;
  const step = Math.max(SLOT_STEP_MINUTES, CryoSchedule.blockedMinutes(duration));
  for (let minute = OPEN_MINUTES; minute + duration <= CLOSE_MINUTES; minute += step) {
    const time = `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
    const start = new Date(slotIso(bk.dateKey, time)).getTime();
    const busy = isUnavailable(start, start + CryoSchedule.blockedMinutes(duration) * 60000);
    const slot = document.createElement("button");
    slot.type = "button";
    slot.className = "time-slot" + (busy ? " booked" : "") + (time === bk.time ? " selected" : "");
    slot.textContent = time;
    slot.disabled = busy;
    slot.title = busy ? "Энэ цаг захиалгатай" : `${duration} минут`;
    if (!busy) slot.onclick = () => pickTime(time, slot);
    grid.appendChild(slot);
  }
}

function pickTime(time, el) {
  bk.time = time;
  document.querySelectorAll(".time-slot").forEach((s) => s.classList.remove("selected"));
  el.classList.add("selected");
}

function setStepDots(active) {
  [1, 2, 3].forEach((i) => {
    const dot = document.getElementById("dot" + i);
    const line = document.getElementById("line" + i);
    if (!dot) return;
    dot.className = "step-dot" + (i < active ? " done" : i === active ? " active" : "");
    if (line) line.className = "step-line" + (i < active ? " done" : "");
  });
}
function showPanel(id) {
  ["step1", "step2", "step2b", "step3"].forEach((p) => document.getElementById(p)?.classList.remove("active"));
  document.getElementById(id)?.classList.add("active");
}
function goStepNum(n) {
  setStepDots(n);
  showPanel("step" + n);
}

function whenText() {
  const d = new Date(bk.dateKey + "T12:00:00");
  return `${d.getMonth() + 1}-р сарын ${d.getDate()} (${WD[d.getDay()]}) · ${bk.time}`;
}

function setBookingWho(org) {
  bk.org = !!org;
  [["whoPerson", !bk.org], ["whoOrg", bk.org]].forEach(([id, on]) => {
    const b = document.getElementById(id);
    if (b) { b.classList.toggle("active", on); b.setAttribute("aria-selected", String(on)); }
  });
  document.querySelectorAll(".org-only").forEach((el) => { el.hidden = !bk.org; });
  document.querySelectorAll(".person-only").forEach((el) => { el.hidden = bk.org; });
  setText("b_name_label", bk.org ? "Холбогдох хүний нэр" : "Нэр");
}

function submitBooking() {
  return bk.org ? submitOrgBooking() : startPayment();
}

async function submitOrgBooking() {
  const organization = document.getElementById("b_org")?.value.trim();
  const name = document.getElementById("b_name")?.value.trim();
  const phone = cleanPhone(document.getElementById("b_phone")?.value);
  const headcount = Math.round(Number(document.getElementById("b_count")?.value));
  const note = document.getElementById("b_note")?.value.trim() || "";
  if (!organization) return shakeInput("b_org");
  if (!name) return shakeInput("b_name");
  if (!phone) { showToast("Утасны дугаараа 8 оронтойгоор оруулна уу"); return shakeInput("b_phone"); }
  if (!(headcount >= 1 && headcount <= 500)) { showToast("Хүний тоог 1–500 хооронд оруулна уу"); return shakeInput("b_count"); }
  if (bk.saving) return;
  if (!window.cryoData?.ready) return showToast("Захиалгын системтэй холбогдож чадсангүй");
  bk.saving = true;
  const button = document.getElementById("bookingPayButton");
  if (button) button.disabled = true;
  let res;
  try {
    res = await window.cryoData.webBooking({ action: "org", category: bk.category.key, starts_at: slotIso(bk.dateKey, bk.time), organization, name, phone, headcount, note });
  } finally {
    bk.saving = false;
    if (button) button.disabled = false;
  }
  if (res?.error) {
    showToast(res.error);
    if (res.status === 409) { bk.time = ""; goStepNum(1); await refreshAvailability(); }
    return;
  }
  bk.hold = { ...res.data, name, phone };
  setText("bookingRef", res.data.ref);
  setText("successTitle", "Байгууллагын захиалга хүлээн авлаа");
  setText("successSub", "Бид тантай удахгүй холбогдож цагийг баталгаажуулна.");
  const det = document.getElementById("confirmDetails");
  if (det) {
    const who = document.createElement("strong");
    who.setAttribute("translate", "no");
    who.textContent = `${organization} · ${name} · ${phone}`;
    det.replaceChildren(who, document.createElement("br"),
      `❄ ${bk.category?.label || ""} · ${whenText()}`, document.createElement("br"), `${headcount} хүн`);
  }
  setStepDots(3);
  showPanel("step3");
}

function goStep2() {
  if (!bk.category) return showToast("Үйлчилгээний төрлөө сонгоно уу");
  if (!bk.dateKey) return showToast("Өдрөө сонгоно уу");
  if (!bk.time) return showToast("Цагаа сонгоно уу");
  setText("sum_service", bk.category.label);
  setText("sum_date", whenText());
  setText("sum_deposit", `Анх удаа ${moneyMn(FIRST_BOOKING_FEE)} · дараагийнх үнэгүй`);
  const pay = document.getElementById("bookingPayButton");
  if (pay) pay.textContent = bk.org ? "Захиалга илгээх →" : "Үргэлжлүүлэх →";
  setBookingWho(bk.org);
  setStepDots(2);
  showPanel("step2");
  setTimeout(() => document.getElementById("b_name")?.focus(), 60);
}

/* 8-digit Mongolian number, with or without +976 and spaces */
function cleanPhone(value) {
  const d = String(value || "").replace(/\D/g, "").replace(/^976(?=\d{8}$)/, "");
  return /^\d{8}$/.test(d) ? d : "";
}

async function startPayment() {
  const name = document.getElementById("b_name")?.value.trim();
  const phone = cleanPhone(document.getElementById("b_phone")?.value);
  if (!name) return shakeInput("b_name");
  if (!phone) { showToast("Утасны дугаараа 8 оронтойгоор оруулна уу"); return shakeInput("b_phone"); }
  if (bk.saving) return;
  if (!window.cryoData?.ready) return showToast("Захиалгын системтэй холбогдож чадсангүй");
  bk.saving = true;
  const button = document.getElementById("bookingPayButton");
  if (button) button.disabled = true;
  let res;
  try {
    res = await window.cryoData.webBooking({ action: "hold", category: bk.category.key, starts_at: slotIso(bk.dateKey, bk.time), name, phone });
  } finally {
    bk.saving = false;
    if (button) button.disabled = false;
  }
  if (res?.error) {
    showToast(res.error);
    if (res.status === 409) { bk.time = ""; goStepNum(1); await refreshAvailability(); }
    return;
  }
  bk.hold = { ...res.data, name, phone };
  // paid the 100 000₮ on an earlier booking: confirmed, no QR
  if (res.data.free) return showSuccess(res.data);
  showQR(res.data);
}

function showQR(data) {
  const img = document.getElementById("qrImage");
  if (img) img.src = data.qr_image ? `data:image/png;base64,${data.qr_image}` : "";
  setText("qrAmount", moneyMn(data.amount));
  setText("qrStatus", "");
  const banks = document.getElementById("qpayBanks");
  if (banks) {
    banks.replaceChildren();
    for (const u of (data.urls || []).slice(0, 24)) {
      if (!/^[a-z][a-z0-9+.-]*:/i.test(String(u.link || "")) || /^javascript:/i.test(u.link)) continue;
      const a = document.createElement("a");
      a.className = "qpay-bank"; a.href = u.link; a.rel = "noopener";
      if (u.logo && /^https:\/\//.test(u.logo)) { const i = document.createElement("img"); i.src = u.logo; i.alt = ""; i.width = 28; i.height = 28; a.append(i); }
      a.append(document.createTextNode(u.description || u.name || "Банк"));
      banks.appendChild(a);
    }
  }
  showPanel("step2b");
  startTimer(data.expires_at);
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = setInterval(() => checkPayment(false), 4000);
}

function startTimer(expiresAt) {
  if (qrInterval) clearInterval(qrInterval);
  const end = Date.parse(expiresAt || "") || Date.now() + 15 * 60000;
  const el = document.getElementById("qrTimer");
  const tick = () => {
    const secs = Math.max(0, Math.round((end - Date.now()) / 1000));
    if (el) el.textContent = `${String(Math.floor(secs / 60)).padStart(2, "0")}:${String(secs % 60).padStart(2, "0")}`;
    if (!secs) clearInterval(qrInterval);
  };
  tick();
  qrInterval = setInterval(tick, 1000);
}

async function checkPayment(byHand) {
  if (!bk.hold || bk.checking) return;
  bk.checking = true;
  let res;
  try { res = await window.cryoData.webBooking({ action: "check", ref: bk.hold.ref }); }
  finally { bk.checking = false; }
  if (res?.error) { if (byHand) setText("qrStatus", res.error); return; }
  const row = res.data;
  if (row.status === "paid" && row.booking_status === "cancelled") {
    stopPolling();
    setText("qrStatus", "Төлбөр орсон боловч цагийн хугацаа дууссан тул энэ цаг өөр хүнд захиалагдсан байна. Бид тантай удахгүй холбогдож өөр цаг товлоно. Захиалгын дугаар: " + row.ref);
    return;
  }
  if (row.status === "paid") return showSuccess(row);
  if (row.status === "expired" || row.status === "failed") {
    stopPolling();
    setText("qrStatus", "Төлбөрийн хугацаа дууссан тул цаг чөлөөлөгдлөө. Дахин захиална уу.");
    return;
  }
  if (byHand) setText("qrStatus", "Төлбөр хараахан орж ирээгүй байна. Төлсний дараа хэдэн секунд хүлээнэ үү.");
}

function stopPolling() {
  if (pollTimer) clearInterval(pollTimer);
  if (qrInterval) clearInterval(qrInterval);
  pollTimer = null;
}

function showSuccess(row) {
  stopPolling();
  const free = !!row.free;
  setText("successTitle", "Таны цаг амжилттай баталгаажлаа");
  setText("successSub", free ? "Та өмнө нь 100,000₮ төлсөн тул энэ захиалга үнэгүй. Тохирсон цагтаа ирээрэй."
    : "Төлбөр орлоо. Цаашдын захиалгууд тань үнэгүй. Тохирсон цагтаа ирээрэй.");
  setText("bookingRef", row.ref);
  const det = document.getElementById("confirmDetails");
  if (det) {
    const who = document.createElement("strong");
    who.setAttribute("translate", "no");
    who.textContent = `${bk.hold.name} · ${bk.hold.phone}`;
    det.replaceChildren(who, document.createElement("br"),
      `❄ ${bk.category?.label || ""} · ${whenText()}`, document.createElement("br"),
      free ? "Үнэгүй (өмнө 100,000₮ төлсөн)" : `${moneyMn(row.amount || bk.hold.amount)} төлсөн · дараагийнх үнэгүй`);
  }
  setStepDots(3);
  showPanel("step3");
}

function openModal() {
  openBookingModal();
}

async function openBookingModal() {
  stopPolling();
  bk = { category: null, categories: bk.categories || [], service: null, dateKey: fmtKey(dateFromOffset(0)), time: "", blocks: [], hold: null, org: false };
  setBookingWho(false);
  dateOffset = 0;
  buildDateTabs();
  buildTimeGrid();
  const prof = window.cryoAuth?.profile;
  const nameEl = document.getElementById("b_name");
  if (nameEl) nameEl.value = prof?.full_name || "";
  const phoneEl = document.getElementById("b_phone");
  if (phoneEl) phoneEl.value = "";
  setStepDots(1);
  showPanel("step1");
  const overlay = document.getElementById("modalOverlay");
  overlay.classList.add("open");
  overlay.setAttribute("aria-hidden", "false");
  document.body.style.overflow = "hidden";
  await loadBookingSetup();
  if (bk.categories.length === 1) await pickCategory(bk.categories[0].key);
  if (availabilityUnsubscribe) availabilityUnsubscribe();
  if (window.cryoData?.subscribeAvailability) {
    availabilityUnsubscribe = window.cryoData.subscribeAvailability(() => refreshAvailability());
  }
}

function closeModal() {
  stopPolling();
  if (availabilityUnsubscribe) availabilityUnsubscribe();
  availabilityUnsubscribe = null;
  const overlay = document.getElementById("modalOverlay");
  overlay.classList.remove("open");
  overlay.setAttribute("aria-hidden", "true");
  document.body.style.overflow = "";
}
function closeModalOnBg(e) {
  if (e.target === document.getElementById("modalOverlay")) closeModal();
}
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && document.getElementById("modalOverlay")?.classList.contains("open")) closeModal();
});

function setText(id, val) {
  const el = document.getElementById(id);
  if (el) el.textContent = val;
}
function shakeInput(id) {
  const el = document.getElementById(id);
  if (!el) return;
  el.style.borderColor = "#ff6b6b";
  el.style.animation = "shake .35s ease";
  setTimeout(() => { el.style.borderColor = ""; el.style.animation = ""; }, 600);
  el.focus();
  if (!document.getElementById("shake-style")) {
    const s = document.createElement("style");
    s.id = "shake-style";
    s.textContent = "@keyframes shake{0%,100%{transform:translateX(0)}20%{transform:translateX(-5px)}40%{transform:translateX(5px)}60%{transform:translateX(-4px)}80%{transform:translateX(4px)}}";
    document.head.appendChild(s);
  }
}
function showToast(msg) {
  document.getElementById("cryo-toast")?.remove();
  const toast = document.createElement("div");
  toast.id = "cryo-toast";
  toast.className = "toast";
  toast.textContent = msg;
  document.body.appendChild(toast);
  requestAnimationFrame(() => toast.classList.add("show"));
  setTimeout(() => { toast.classList.remove("show"); setTimeout(() => toast.remove(), 500); }, 2800);
}
