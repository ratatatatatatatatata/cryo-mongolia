import { previousCustomers } from "./booking-packages.js";
import { bookingGroups, bookingUsage } from "./booking-groups.js";
/* ══════════════════════════════════════════════════════════════
   °CRYO Mongolia — admin dashboard
   Supabase auth + role-gated reporting. No build step.
   Roles: owner (grants admin) › admin (runs the centre) › staff (own sales and attendance)
   ══════════════════════════════════════════════════════════════ */

import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";
import { customerPicker } from "./customer-picker.js";
import { matchesName, nameKey } from "./name-search.js";
import "./booking-time.js";
import { mountDaySheet } from "./day-sheet.js";
import { parseCommand, freeTimes, describeDay, findNamed, findCustomers, sameName, similarCustomers, similarNames, HELP_GROUPS, METHOD_LABEL } from "./staff-assistant.js";

const CFG = window.CRYO_SUPABASE || {};
const $ = (id) => document.getElementById(id);
const esc = (v) => String(v ?? "");
const money = (n) => "₮" + Number(n || 0).toLocaleString("en-US");

const STATUS_MN = {
  pending: "Хүлээгдэж буй",
  confirmed: "Баталгаажсан",
  done: "Биелсэн",
  cancelled: "Цуцалсан",
};
const DEVICES = [
  ["cryo_cabin", "Cabin", "f_cabin"],
  ["oxy_pro", "OxyPro", "f_oxy"],
  ["led_pro", "LedPro", "f_led"],
  ["x_cryo", "X°Cryo", "f_xcryo"],
  ["zerobody", "Zero", "f_zero"],
  ["normatec", "Norma", "f_norma"],
  ["oxygen", "Oxygen", "f_oxygen"],
];
const PAYS = [
  ["golomt", "Голомт", "f_golomt"],
  ["khan", "Хаан", "f_khan"],
  ["cash", "Бэлэн", "f_cash"],
  ["invoice", "Нэхэмжлэх", "f_invoice"],
  ["barter", "Barter", "f_barter"],
  ["gift_card", "Gift card", "f_gift"],
  ["internal_amount", "Дотоод", "f_internal_amount"],
  ["refund", "Буцаалт", "f_refund"],
];

// Declared up here because boot() wires the forms before the rest of the module is evaluated.
const CHECKOUT_FIELDS = ['f_golomt','f_khan','f_cash','f_invoice','f_barter','f_gift'];
const ROLE_MN = {
  owner: "Үндсэн админ",
  admin: "Админ",
  staff: "Ажилтан",
  customer: "Үйлчлүүлэгч",
};
const SHARED_STAFF_EMAIL = "cryomongolia@gmail.com";

const ADMIN_ONLY_NAV = [
  "navOverview", "navCoverage", "navExpenses", "navServices",
  "navStaff", "navInventory", "navPayroll", "navUsers",
];

let sb = null;
let daySheet = null; // «Өдрийн бүртгэл», mounted in boot()
let me = null; // { id, email, full_name, role }
let cache = {
  bookings: [], messages: [], services: [], packages: [], users: [], months: [],
  sales: [], expenses: [], staff: [], customers: [], attendance: [], workdays: [], dailyStatus: [], inventory: [],
  contracts: [], redemptions: [], payroll: [], schedule: [], sessions: [], saleDeletionRequests: [],
};
let bkFilter = "all";
let bkDevice = "all";
let bkSelectedSlots = [];
let bkFrom = '', bkTo = ''; // applied only when «Шүүх» is pressed
let bkSubService = {}; // calendar id → chosen treatment id
let bkTeams = [];
let todayStage = "all";
let bookingsLoadState = "loading";
let cpkSearch = "";
let cpkStatus = "all";
let cpkPkg = "all";
let overviewYear = String(new Date().getFullYear());
let attendanceYear = "all";
let attendanceStaff = "all";
let selectedAttendanceDate = localDateKey(new Date());
let sharedStaffId = null;
let paymentBooking = null;
window.addEventListener('cryo:booking-updated',({detail})=>{const row=cache.bookings.find(b=>b.id===detail?.id);if(row)Object.assign(row,detail);renderBookings();});

window.addEventListener("cryo:sale-saved", ({ detail: sale }) => {
  if (!sale?.id) return;
  cache.sales = [sale, ...cache.sales.filter(item => item.id !== sale.id)];
  renderReports();
  renderLedger();
  renderTodayDesk();
  daySheet?.render();
});

/* ── tiny DOM helpers ─────────────────────────────────────────── */
function show(el, on = true) {
  if (el) el.style.display = on ? "" : "none";
}
function isAdminUser() {
  return me?.role === "owner" || me?.role === "admin";
}
function isSharedStaffAccount() {
  return me?.role === "staff" && String(me?.email || "").toLowerCase() === SHARED_STAFF_EMAIL;
}
function selectedSharedStaff() {
  return isSharedStaffAccount()
    ? cache.staff.find((staff) => Number(staff.id) === Number(sharedStaffId) && staff.active)
    : null;
}
function saleBelongsToStaff(sale, staff) {
  if (!staff) return false;
  const names = [staff.name, ...(staff.aliases || [])]
    .map((name) => String(name || "").trim().toLowerCase())
    .filter(Boolean);
  return Number(sale.staff_id) === Number(staff.id)
    || (!sale.staff_id && names.includes(String(sale.therapist || "").trim().toLowerCase()));
}
function cell(text, cls) {
  const td = document.createElement("td");
  if (cls) td.className = cls;
  td.textContent = esc(text);
  return td;
}
function notice(host, kind, text) {
  host.innerHTML = "";
  const d = document.createElement("div");
  d.className = "notice " + kind;
  d.textContent = text;
  host.appendChild(d);
}
function fmtDate(v) {
  if (!v) return "—";
  const d = new Date(v);
  if (isNaN(d)) return esc(v);
  return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, "0")}.${String(d.getDate()).padStart(2, "0")}`;
}

/* ══════════════════════════════════════════════════════════════
   BOOT
   ══════════════════════════════════════════════════════════════ */
(async function boot() {
  wireNav();
  wireDailyWorkspace();
  wireAdminTasks();
  wireOverview();
  wireBookingFilters();
  wireReports();
  wireLedger();
  wireImport();
  wireExpenses();
  wireCustomers();
  for (const [nameId,phoneId] of [['bkNewName','bkNewPhone'],['f_name','f_phone'],['cpk_customer','cpk_phone'],['pay_customer','pay_phone']]) {
    const input=$(nameId); if(!input) continue;
    if(!$(phoneId)){const field=document.createElement('div');field.className='field';const label=document.createElement('label');label.htmlFor=phoneId;label.textContent='Утас';const phone=document.createElement('input');phone.id=phoneId;phone.type='tel';phone.className='ctl';phone.required=true;phone.maxLength=30;field.append(label,phone);input.closest('.field').after(field);}
    customerPicker(input,()=>previousCustomers(cache.customers,cache.bookings,cache.sales),c=>{const phone=$(phoneId);if(c){phone.value=c.phone||'';input.dataset.pickedPhone=c.phone||'';}else if(input.dataset.pickedPhone&&phone.value===input.dataset.pickedPhone){phone.value='';input.dataset.pickedPhone='';}input.dataset.customerId=c?.id?String(c.id):'';});
  }
  wireStaff();
  wireAttendance();
  wireInventory();
  wireContracts();
  wirePayroll();
  wireAssistant();
  daySheet = mountDaySheet($("daySheetPanel"), {
    cache, db: () => sb, fetchAll, today: bookingDateToday, isAdmin: isAdminUser, employee: bookingEmployee,
    customers: () => previousCustomers(cache.customers, cache.bookings, cache.sales),
    reportable: isReportableSale,
    hasClaim: (id) => todayClaims.has(Number(id)),
    openPackageBooking: openPackageCompletion,
    isPendingDelete: (id) => Boolean(pendingDeletionFor(id)),
    remove: (sale) => (isAdminUser() ? archiveSale(sale) : requestSaleDeletion(sale)),
    onPaid(data) { applyCheckoutResult({ bookings: [], ...data }); if (data.bookings) { renderBookings(); renderOverview(); } },
    onPackage(rows) {
      const ids = new Set(rows.map((r) => Number(r.id)));
      cache.redemptions = [...cache.redemptions.filter((r) => !ids.has(Number(r.id))), ...rows];
      renderContracts();
      window.dispatchEvent(new CustomEvent("cryo:package-redemptions-changed"));
    },
    onGift: () => window.dispatchEvent(new CustomEvent("cryo:gift-cards-changed")),
  });

  /* the login screen always renders; it just explains itself when the
     project has no anon key yet, instead of vanishing behind a setup page */
  if (!CFG.url || !CFG.anonKey) {
    show($("authGate"));
    show($("cfgWarn"));
    $("authBtn").disabled = true;
    $("authBtn").textContent = "Supabase холбогдоогүй";
    $("gateTabs").style.display = "none";
    return;
  }
  sb = createClient(CFG.url, CFG.anonKey);

  wireAuthForm();
  $("signOut").addEventListener("click", () => sb.auth.signOut());
  $("denyOut").addEventListener("click", () => sb.auth.signOut());
  $("refreshBtn").addEventListener("click", loadAll);

  sb.auth.onAuthStateChange((event, session) => {
    if (session && session.user.id === me?.id && ['SIGNED_IN','TOKEN_REFRESHED','INITIAL_SESSION'].includes(event)) return;
    setTimeout(route, 0);
  });
  await route();
})();

async function route() {
  const { data } = await sb.auth.getSession();
  const session = data.session;

  if (session && session.user.id === me?.id && $("shell").style.display !== "none") return;

  if (!session) {
    me = null;
    show($("authGate"));
    show($("denyGate"), false);
    show($("shell"), false);
    return;
  }

  const { data: prof, error } = await sb
    .from("profiles")
    .select("id,email,full_name,role")
    .eq("id", session.user.id)
    .maybeSingle();

  if (error) {
    show($("authGate"));
    notice($("authMsg"), "err", "Профайл уншиж чадсангүй: " + error.message);
    return;
  }

  me = prof || { id: session.user.id, email: session.user.email, role: "staff" };

  if (me.role !== "owner" && me.role !== "admin" && me.role !== "staff") {
    show($("authGate"), false);
    show($("shell"), false);
    show($("denyGate"));
    $("denyWho").textContent = me.email || "";
    return;
  }

  show($("authGate"), false);
  show($("denyGate"), false);
  show($("shell"));

  $("meMail").textContent = me.email || "";
  const badge = $("meRole");
  badge.textContent = ROLE_MN[me.role] || me.role;
  badge.className = "side-role role-" + me.role;
  const isAdmin = me.role === "owner" || me.role === "admin";
  ADMIN_ONLY_NAV.forEach((id) => show($(id), isAdmin && (id !== "navUsers" || me.role === "owner")));
  show($("navBookings"), true);
  show($("navMessages"), true);
  show($("navCustomers"), true);
  show($("navReports"), true);
  show($("navPackages"), true);
  show($("navAttendance"), true);
  show($("attAdd"), isAdmin);
  show($("todayStatusPanel"), isAdmin);
  show($("staffAttendancePanel"), !isAdmin);
  show($("attendanceDatePanel"), isAdmin);
  show($("ledImport"), isAdmin);
  show($("ledReviewWrap"), isAdmin);
  show($("cpkAdd"), isAdmin);
  if (!isAdmin) show($("cpkForm"), false);

  $("pkgCatalogTitle").textContent = isAdmin ? "Багцын төрөл" : "Багцын мэдээлэл";
  $("pkgCatalogSub").textContent = isAdmin
    ? "Багцын үнэ, хөнгөлөлт, идэвхтэй эсэх"
    : "Үйлчилгээний багцуудын үнэ болон нөхцөл";

  $("navReports").lastChild.textContent = me.role === "staff" ? " Өнөөдрийн борлуулалт" : " Борлуулалт, тайлан";
  $("repTitle").textContent = me.role === "staff" ? "Өнөөдрийн борлуулалт" : "Тайлан";
  show($("repFiltersPanel"), isAdmin);
  document.body.classList.toggle('staff-readonly-reports', !isAdmin);
  if (!isAdmin) $("navReports").parentElement.insertBefore($("navReports"), document.querySelector('.side-foot'));
  else $("navReports").parentElement.insertBefore($("navReports"), $("navLedger"));

  if (!isAdmin) {
    switchView("day");
  }
  tidyStaffNav(!isAdmin);

  bookingsLoadState = "loading";
  renderTodayDesk();
  await loadAll();
  setupBookingRealtime();
  setupAttendanceRealtime();
}

// Staff work from a handful of pages; the rest stay one tap away under «Бусад».
const STAFF_MORE_NAV = ["navReports", "navMessages", "navSportsTeams"];
function tidyStaffNav(on) {
  const foot = document.querySelector("#shell .side-foot");
  let more = $("navMore");
  if (!more) {
    more = document.createElement("details");
    more.id = "navMore";
    const title = document.createElement("summary");
    title.className = "nav-item";
    title.textContent = "Бусад";
    more.append(title);
  }
  if (!on) { STAFF_MORE_NAV.forEach((id) => { if (more.contains($(id))) foot.before($(id)); }); more.remove(); return; }
  foot.before(more);
  STAFF_MORE_NAV.forEach((id) => { if ($(id)) more.append($(id)); });
}

let adminBookingChannel = null;
function setupBookingRealtime() {
  if (adminBookingChannel || !sb) return;
  adminBookingChannel = sb.channel("erp-bookings-live")
    .on("postgres_changes", { event: "*", schema: "public", table: "booking_blocks" }, async () => {
      const result = await fetchAll(() => sb.from("bookings").select("*").order("created_at", { ascending: false }).order("id", { ascending: false }));
      if (!result.error) {
        bookingsLoadState = "ready";
        cache.bookings = result.data || [];
        const salesResult=await fetchAll(() => sb.from('sales').select('*').is('archived_at',null).order('id'));
        if (!salesResult.error) { cache.sales=salesResult.data || []; renderReports(); renderLedger(); }
        renderBookings();
        renderOverview();
      }
    })
    .subscribe();
}

let attendanceChannel = null;
function setupAttendanceRealtime() {
  if (attendanceChannel || !sb) return;
  attendanceChannel = sb.channel("erp-attendance-live")
    .on("postgres_changes", { event: "*", schema: "public", table: "attendance" }, async () => {
      const result = await fetchAll(() => sb.from("attendance").select("*").order("work_date", { ascending: false }).order("id", { ascending: false }));
      if (!result.error) {
        cache.attendance = result.data || [];
        renderAttendance();
        renderOverview();
      }
    })
    .subscribe();
}

/* ══════════════════════════════════════════════════════════════
   AUTH
   ══════════════════════════════════════════════════════════════ */
function wireAuthForm() {
  let mode = "signin";
  wirePasswordVisibility("au_pass", "au_pass_toggle");
  const tabs = document.querySelectorAll(".gate-tabs button");
  tabs.forEach((b) =>
    b.addEventListener("click", () => {
      tabs.forEach((x) => x.classList.remove("on"));
      b.classList.add("on");
      mode = b.dataset.mode;
      show($("nameField"), mode === "signup");
      $("authBtn").textContent = mode === "signup" ? "Бүртгүүлэх" : "Нэвтрэх";
      $("au_pass").setAttribute(
        "autocomplete",
        mode === "signup" ? "new-password" : "current-password",
      );
      resetPasswordVisibility("au_pass", "au_pass_toggle");
      $("authMsg").innerHTML = "";
    }),
  );

  $("authForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = $("authBtn");
    const email = $("au_email").value.trim();
    const password = $("au_pass").value;
    btn.disabled = true;

    if (mode === "signup") {
      const { error } = await sb.auth.signUp({
        email,
        password,
        options: { data: { full_name: $("au_name").value.trim() } },
      });
      btn.disabled = false;
      if (error) return notice($("authMsg"), "err", error.message);
      notice(
        $("authMsg"),
        "ok",
        "Бүртгэл үүслээ. И-мэйл баталгаажуулалт асуувал шуудангаа шалгана уу. Дараа нь үндсэн админаас эрх авна.",
      );
      return;
    }

    const { error } = await sb.auth.signInWithPassword({ email, password });
    btn.disabled = false;
    if (error) notice($("authMsg"), "err", error.message);
  });
}

function wirePasswordVisibility(inputId, buttonId) {
  const input = $(inputId);
  const button = $(buttonId);
  if (!input || !button) return;
  button.addEventListener("click", () => {
    const show = input.type === "password";
    input.type = show ? "text" : "password";
    button.textContent = show ? "Нуух" : "Харах";
    button.setAttribute("aria-pressed", String(show));
    button.setAttribute("aria-label", show ? "Нууц үг нуух" : "Нууц үг харуулах");
    input.focus({ preventScroll: true });
  });
}

function resetPasswordVisibility(inputId, buttonId) {
  const input = $(inputId);
  const button = $(buttonId);
  if (!input || !button) return;
  input.type = "password";
  button.textContent = "Харах";
  button.setAttribute("aria-pressed", "false");
  button.setAttribute("aria-label", "Нууц үг харуулах");
}

/* ══════════════════════════════════════════════════════════════
   NAV
   ══════════════════════════════════════════════════════════════ */
function wireNav() {
  document.querySelectorAll(".nav-item[data-view]").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".nav-item[data-view]").forEach((b) => b.classList.remove("on"));
      btn.classList.add("on");
      const v = btn.dataset.view;
      document.querySelectorAll(".view").forEach((s) => {
        s.classList.toggle("on", s.dataset.panel === v);
      });
      syncSharedStaffPickerVisibility(v);
      if(v==="reports")void loadTodayMoneyReport();
      if(v==="day")void daySheet?.refresh();
    });
  });
}

function switchView(view) {
  document.querySelectorAll(".nav-item[data-view]").forEach((b) => b.classList.toggle("on", b.dataset.view === (view === "ledger" ? "reports" : view)));
  document.querySelectorAll(".view").forEach((s) => s.classList.toggle("on", s.dataset.panel === view));
  syncSharedStaffPickerVisibility(view);
  if(view==="reports")void loadTodayMoneyReport();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function wireBookingFilters() {
  $("bkFilters").addEventListener("click", (e) => {
    const b = e.target.closest(".chip-btn");
    if (!b) return;
    $("bkFilters")
      .querySelectorAll(".chip-btn")
      .forEach((x) => x.classList.remove("on"));
    b.classList.add("on");
    bkFilter = b.dataset.status;
    renderBookings();
  });
}

/* ══════════════════════════════════════════════════════════════
   DATA
   ══════════════════════════════════════════════════════════════ */
/* Supabase caps a single response at 1000 rows however large a .limit()
   asks for, so a table with more than that silently arrives truncated —
   the sales ledger came back as the newest 1000 rows and a whole year
   looked missing. Page through with .range() until a short page arrives.
   Each job is a function because a query builder can only be used once. */
const PAGE = 1000;

async function fetchAll(build, max = 50000) {
  const rows = [];
  for (let from = 0; from < max; from += PAGE) {
    const { data, error } = await build().range(from, from + PAGE - 1);
    if (error) return { data: rows, error };
    rows.push(...(data || []));
    if (!data || data.length < PAGE) break;
  }
  return { data: rows, error: null };
}

async function loadAll() {
  const jobs = [
    () => sb.from("bookings").select("*").order("created_at", { ascending: false }).order("id", { ascending: false }),
    () => sb.from("contact_messages").select("*").order("created_at", { ascending: false }).order("id", { ascending: false }),
    () => sb.from("services").select("*").order("sort", { ascending: true }),
    () => sb.from("packages").select("*").is("archived_at", null).order("sort", { ascending: true }),
    () => sb.from("report_monthly").select("*"),
    () => sb.from("sales").select("*").is("archived_at", null).order("sale_date", { ascending: false }).order("id", { ascending: false }),
    () => sb.from("expenses").select("*").order("spend_date", { ascending: false }).order("id", { ascending: false }),
    () => sb.from("staff").select("*").order("sort", { ascending: true }),
    () => sb.from("customers").select("*").order("updated_at", { ascending: false }).order("id", { ascending: false }),
    () => sb.from("attendance").select("*").order("work_date", { ascending: false }).order("id", { ascending: false }),
    () => sb.from("inventory_items").select("*").order("name", { ascending: true }),
    () => sb.from("staff_workdays").select("*").order("work_date", { ascending: false }).order("id", { ascending: false }),
    () => sb.from("daily_staff_status").select("*").order("work_date", { ascending: false }).order("id", { ascending: false }),
    () => sb.from("customer_package_contracts").select("*").order("purchased_on", { ascending: false }).order("id", { ascending: false }),
    () => sb.from("package_redemptions").select("id,contract_id,session_id,used_on,units,service_id,service_label,staff_id,notes").order("id", { ascending: true }),
    () => sb.from("payroll").select("*").order("work_date", { ascending: false }).order("id", { ascending: false }),
    () => sb.from("sale_deletion_requests").select("*").order("created_at", { ascending: false }).order("id", { ascending: false }),
    /* the shift plan and the visit ledger; either table may not exist yet on an older database */
    () => sb.from("staff_schedule").select("id,staff_id,staff_name,work_date,shift_start,shift_end,note").order("work_date", { ascending: true }).order("id", { ascending: true }),
    () => sb.from("service_sessions").select("id,session_date,customer_label,service_id,service_label,notes").order("session_date", { ascending: false }).order("id", { ascending: false }),
  ];
  const PROFILE_AT = jobs.length;
  if (me.role === "owner") {
    jobs.push(() => sb.from("profiles").select("*").order("created_at", { ascending: true }));
  }

  const res = await Promise.all(jobs.map((job) => fetchAll(job)));
  bookingsLoadState = res[0].error ? "error" : "ready";
  if (!res[0].error) cache.bookings = res[0].data || [];
  cache.messages = res[1].data || [];
  cache.services = res[2].data || [];
  cache.packages = res[3].data || [];
  cache.months = res[4].data || [];
  cache.deskSalesReady = !res[5].error;
  cache.deskPackagesReady = !res[13].error && !res[14].error;
  cache.sales = res[5].data || [];
  cache.expenses = res[6].data || [];
  cache.staff = res[7].data || [];
  setupSharedStaffPicker();
  cache.customers = res[8].data || [];
  cache.attendance = res[9].data || [];
  cache.inventory = res[10].data || [];
  cache.workdays = res[11].data || [];
  cache.dailyStatus = res[12].data || [];
  cache.contracts = res[13].data || [];
  cache.redemptions = res[14].data || [];
  cache.payroll = res[15].data || [];
  cache.saleDeletionRequests = res[16].data || [];
  cache.schedule = res[17].data || [];
  cache.sessions = res[18].data || [];
  renderShiftPlan();
  cache.users = res[PROFILE_AT] ? res[PROFILE_AT].data || [] : [];

  const firstErr = res.find((r) => r.error);
  if (firstErr && firstErr.error) {
    console.warn("[admin] load:", firstErr.error.message);
  }

  renderOverview();
  renderCoverage();
  renderLedger();
  renderSaleDeletionRequests();
  renderExpenses();
  renderReports();
  renderBookings();
  renderMessages();
  renderServices();
  renderPackages();
  renderContracts();
  renderPayroll();
  renderUsers();
  renderCustomers();
  renderStaff();
  renderAttendance();
  renderInventory();
  daySheet?.render();
}

function setupSharedStaffPicker() {
  const wrap = $("sharedStaffPicker");
  const select = $("sharedStaffSelect");
  if (!wrap || !select) return;
  const activeView = document.querySelector(".view.on")?.dataset.panel || "reports";
  show(wrap, isSharedStaffAccount() && activeView !== "attendance" && activeView !== "day");
  if (!isSharedStaffAccount()) return;

  const activeStaff = cache.staff.filter((staff) => staff.active);
  const saved = Number(sessionStorage.getItem("cryo-active-staff"));
  if (!activeStaff.some((staff) => Number(staff.id) === Number(sharedStaffId))) {
    sharedStaffId = activeStaff.some((staff) => Number(staff.id) === saved)
      ? saved
      : null;
  }

  select.innerHTML = '<option value="">Өөрийн нэрийг сонгоно уу</option>';
  activeStaff.forEach((staff) => {
    const option = document.createElement("option");
    option.value = String(staff.id);
    option.textContent = staff.name;
    select.appendChild(option);
  });
  select.value = sharedStaffId ? String(sharedStaffId) : "";
  select.onchange = () => {
    setSharedStaffSelection(select.value);
  };
}

function syncSharedStaffPickerVisibility(view) {
  show($("sharedStaffPicker"), isSharedStaffAccount() && view !== "attendance" && view !== "day");
}

function setSharedStaffSelection(value) {
  sharedStaffId = Number(value) || null;
  if (sharedStaffId) sessionStorage.setItem("cryo-active-staff", String(sharedStaffId));
  else sessionStorage.removeItem("cryo-active-staff");
  if ($("sharedStaffSelect")) $("sharedStaffSelect").value = sharedStaffId ? String(sharedStaffId) : "";
  if ($("attSelfStaff")) $("attSelfStaff").value = sharedStaffId ? String(sharedStaffId) : "";
  if ($("ledForm")) $("ledForm").style.display = "none";
  ledEditing = null;
  paymentBooking = null;
  ledLimit = 100;
  renderReports();
  renderLedger();
  renderAttendance();
  window.dispatchEvent(new Event("cryo:staff-changed"));
}

function renderCoverage() {
  const body = $("coverageBody");
  if (!body) return;
  const inYear = (y) => cache.sales.filter((s) => String(s.sale_date || "").startsWith(y)).length;
  const devices = cache.sales.filter(
    (s) => s.cryo_cabin || s.oxy_pro || s.led_pro || s.x_cryo || s.zerobody || s.normatec || s.oxygen,
  ).length;

  /* expected = what the workbook holds, as counted by scripts/import-workbook.mjs
     and scripts/import-attendance-packages.mjs */
  const rows = [
    ["2026 борлуулалт", 1022, inYear("2026")],
    ["2025 борлуулалт", 853, inYear("2025")],
    ["Зардал", 71, cache.expenses.length],
    ["Үйлчлүүлэгч", 120, cache.customers.length],
    ["Үйлчилгээний нэр", 35, cache.services.filter((x) => x.category === "legacy-import").length],
    ["Үйлчилгээний session (борлуулалтын мөр дотор)", 1041, devices],
    /* 2026 only, read from the Google Sheet by scripts/import-sheet-2026.mjs */
    ["Хэрэглэгчийн багц (2026)", 169, cache.contracts.length],
    ["Багцын оролт", 2203, cache.redemptions.length],
    ["Багцаар орсон бүртгэл (CryoStart 2026)", 875, cache.sessions.length],
    ["Ээлжийн хуваарь (Work Schedule)", 888, cache.schedule.length],
    ["Ирц", 526, cache.workdays.length + cache.attendance.length],
    ["Азот / бараа материал", 69, cache.inventory.length],
    ["Цалин", 648, cache.payroll.length],
  ];
  body.innerHTML = "";
  const labels = { imported: "Баталгаатай орсон", partial: "Хэсэгчилсэн", missing: "Ороогүй" };
  rows.forEach(([name, expected, actual]) => {
    const state = actual >= expected ? "imported" : actual > 0 ? "partial" : "missing";
    const tr = document.createElement("tr");
    tr.appendChild(cell(name, "t-strong"));
    tr.appendChild(cell(String(expected)));
    tr.appendChild(cell(String(actual)));
    const status = document.createElement("td");
    const pill = document.createElement("span");
    pill.className = "pill " + (state === "imported" ? "st-confirmed" : state === "partial" ? "st-pending" : "st-cancelled");
    pill.textContent = labels[state];
    status.appendChild(pill); tr.appendChild(status); body.appendChild(tr);
  });
}

/* ══════════════════════════════════════════════════════════════
   CUSTOMERS — one searchable record instead of repeated workbook names
   ══════════════════════════════════════════════════════════════ */

function normalizePhone(value) {
  let digits = String(value || "").replace(/\D/g, "");
  if (digits.startsWith("976") && digits.length === 11) digits = digits.slice(3);
  return digits;
}

function wireCustomers() {
  if (!$("cusBody")) return;
  $("cusSearch").addEventListener("input", renderCustomers);
  $("cusAdd").addEventListener("click", () => openCustomerForm());
  $("cusCancel").addEventListener("click", closeCustomerForm);
  $("cusSave").addEventListener("click", saveCustomer);
}

let customerEditing = null;

function openCustomerForm(customer = null) {
  customerEditing = customer;
  $("cusFormTitle").textContent = customer ? "Үйлчлүүлэгчийн мэдээлэл засах" : "Шинэ үйлчлүүлэгч";
  $("cusName").value = customer?.full_name || "";
  $("cusPhone").value = customer?.phone || "";
  $("cusEmail").value = customer?.email || "";
  $("cusNote").value = customer?.notes || "";
  let vip = $("cusVip");
  if (!vip) {
    const label = document.createElement("label");
    label.className = "staff-check";
    vip = document.createElement("input"); vip.type = "checkbox"; vip.id = "cusVip";
    const text = document.createElement("span"); text.textContent = "★ VIP хэрэглэгч";
    label.append(vip, text);
    $("cusNote").closest(".form-grid").after(label);
  }
  vip.checked = !!customer?.is_vip;
  vip.closest("label").hidden = !isAdminUser();
  $("cusForm").style.display = "";
  $("cusName").focus();
  $("cusForm").scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function closeCustomerForm() {
  customerEditing = null;
  ["cusName", "cusPhone", "cusEmail", "cusNote"].forEach((id) => ($(id).value = ""));
  $("cusForm").style.display = "none";
}

async function saveCustomer() {
  const fullName = $("cusName").value.trim().replace(/\s+/g, " ");
  const phone = normalizePhone($("cusPhone").value);
  const email = $("cusEmail").value.trim().toLowerCase();
  const note = $("cusNote").value.trim();
  if (!fullName) return alert("Үйлчлүүлэгчийн нэр оруулна уу.");
  if (phone.length !== 8) return alert("Утасны дугаарыг 8 оронтой оруулна уу.");

  const duplicate = cache.customers.find((c) => normalizePhone(c.phone) === phone && Number(c.id) !== Number(customerEditing?.id));
  if (duplicate) return alert("Энэ утасны дугаартай үйлчлүүлэгч бүртгэлтэй байна.");

  const btn = $("cusSave");
  if (btn.disabled) return;
  btn.disabled = true;
  const status = $("cusSaveStatus");
  if (status) status.textContent = "Хадгалж байна…";
  const editId = customerEditing?.id;
  const payload = {
    full_name: fullName,
    phone,
    email: email || null,
    notes: note || null,
  };
  try {
    const query = editId
      ? sb.from("customers").update(payload).eq("id", editId)
      : sb.from("customers").insert({ ...payload, source: "manual" });
    const { data, error } = await query.select("*").single();
    if (error || !data?.id) {
      const message = error?.code === "23505" ? "Энэ дугаар бүртгэлтэй байна. Утсаар хайж одоо байгаа бүртгэлийг нээнэ үү."
        : error?.code === "42501" ? "Хадгалах эрх олгогдоогүй байна. Ажилтны эрхээ шалгуулна уу."
        : "Хадгалалт баталгаажаагүй. Утсаар хайж шалгасны дараа дахин оролдоно уу.";
      if (status) status.textContent = message;
      return alert(message);
    }

    let vipFailed = false;
    if (isAdminUser() && $("cusVip") && !!data.is_vip !== $("cusVip").checked) {
      try {
        const vip = await sb.rpc("set_vip", { p_kind: "customer", p_id: data.id, p_vip: $("cusVip").checked });
        vipFailed = !!vip.error;
        if (!vipFailed) Object.assign(data, vip.data);
      } catch { vipFailed = true; }
    }
    cache.customers = [data, ...cache.customers.filter(c => Number(c.id) !== Number(data.id))];
    $("cusSearch").value = phone;
    closeCustomerForm();
    renderCustomers();
    if (status) status.textContent = vipFailed ? "Үйлчлүүлэгч хадгалагдсан. VIP төлөв хадгалагдаагүй." : "Үйлчлүүлэгч хадгалагдлаа.";
  } catch {
    const message = "Хадгалалтын хариу ирсэнгүй. Утсаар хайж шалгасны дараа дахин оролдоно уу.";
    if (status) status.textContent = message;
    alert(message);
  } finally {
    btn.disabled = false;
  }
}

function renderCustomers() {
  const body = $("cusBody");
  if (!body) return;
  const query = $("cusSearch").value.trim().toLowerCase();
  const digits = normalizePhone(query);
  const rows = cache.customers.filter((c) => {
    if (!query) return true;
    return matchesName(c.full_name, query) ||
      (digits && normalizePhone(c.phone).includes(digits));
  });

  $("cusSub").textContent = `${rows.length} үйлчлүүлэгч · нэр, утсаар хайна`;
  body.innerHTML = "";
  if (!rows.length) {
    body.innerHTML = '<tr><td colspan="6"><div class="empty">Үйлчлүүлэгч олдсонгүй.</div></td></tr>';
    return;
  }
  rows.forEach((customer) => {
    const tr = document.createElement("tr");
    const nameCell = cell(customer.full_name, "t-strong");
    if (customer.is_vip) { const vip = document.createElement("span"); vip.className = "vip-badge"; vip.textContent = "VIP"; nameCell.append(" ", vip); }
    tr.appendChild(nameCell);
    tr.appendChild(cell(customer.phone || "—", "t-mono"));
    tr.appendChild(cell(customer.email || "—"));
    tr.appendChild(cell(fmtDate(customer.created_at), "t-mono"));
    tr.appendChild(cell(customer.notes || "—", "record-note"));
    const actions = document.createElement("td");
    const edit = document.createElement("button");
    edit.className = "btn-sm ghost";
    edit.textContent = "Засах";
    edit.addEventListener("click", () => openCustomerForm(customer));
    actions.appendChild(edit);
    tr.appendChild(actions);
    body.appendChild(tr);
  });
}

/* ══════════════════════════════════════════════════════════════
   OVERVIEW
   ══════════════════════════════════════════════════════════════ */
function availableYears() {
  return [...new Set(cache.sales.map((row) => String(row.sale_date || "").slice(0, 4)).filter((y) => /^\d{4}$/.test(y)))]
    .sort((a, b) => Number(b) - Number(a));
}

function salesInYear(year) {
  return year === "all" ? cache.sales : cache.sales.filter((row) => String(row.sale_date || "").startsWith(year + "-"));
}

function allAttendanceRows() {
  return [
    ...cache.attendance.map((row) => ({ ...row, __table: "attendance", __source: "ERP" })),
    ...cache.workdays.map((row) => ({ ...row, __table: "staff_workdays", __source: "Excel" })),
  ];
}

function fillYearSelect(select, includeAll = true) {
  if (!select) return;
  const current = select.value;
  const years = availableYears();
  select.innerHTML = includeAll ? '<option value="all">Бүх хугацаа</option>' : "";
  years.forEach((year) => {
    const option = document.createElement("option");
    option.value = year;
    option.textContent = year + " он";
    select.appendChild(option);
  });
  if ([...(select.options || [])].some((option) => option.value === current)) select.value = current;
}

function wireOverview() {
  $("ovYear")?.addEventListener("change", (event) => {
    overviewYear = event.target.value;
    renderOverview();
  });
}

function renderOverview() {
  fillYearSelect($("ovYear"));
  if (![...$("ovYear").options].some((option) => option.value === overviewYear)) {
    overviewYear = availableYears()[0] || "all";
  }
  $("ovYear").value = overviewYear;

  const rows = salesInYear(overviewYear);
  const revenue = rows.reduce((sum, row) => sum + rowTotal(row), 0);
  const previousYear = overviewYear === "all" ? null : String(Number(overviewYear) - 1);
  let previousRows = previousYear ? salesInYear(previousYear) : [];
  if (overviewYear === String(new Date().getFullYear())) {
    const cutoff = `${String(new Date().getMonth() + 1).padStart(2, "0")}-${String(new Date().getDate()).padStart(2, "0")}`;
    previousRows = previousRows.filter((row) => String(row.sale_date || "").slice(5, 10) <= cutoff);
  }
  const previousRevenue = previousRows.reduce((sum, row) => sum + rowTotal(row), 0);
  const change = previousRevenue ? ((revenue - previousRevenue) / previousRevenue) * 100 : null;
  const attendanceRows = allAttendanceRows().filter((row) => overviewYear === "all" || String(row.work_date || "").startsWith(overviewYear + "-"));

  $("kRevenue").innerHTML = `<small>₮</small>${revenue.toLocaleString("en-US")}`;
  $("kRevenueNote").textContent = overviewYear === "all" ? "Бүх идэвхтэй борлуулалт" : `${overviewYear} оны борлуулалт`;
  $("kPrevRevenue").innerHTML = `<small>₮</small>${previousRevenue.toLocaleString("en-US")}`;
  $("kPrevRevenueNote").textContent = previousYear
    ? `${previousYear} он${change === null ? " · харьцуулах өгөгдөлгүй" : ` · ${change >= 0 ? "+" : ""}${change.toFixed(1)}%`}`
    : "Бүх хугацаанд харьцуулалт хамаарахгүй";
  $("kTotal").textContent = rows.length.toLocaleString("en-US");
  $("kTotalNote").textContent = rows.length ? `Дундаж ${money(Math.round(revenue / rows.length))}` : "Борлуулалт алга";
  $("kAttendance").textContent = attendanceRows.length.toLocaleString("en-US");
  $("kAttendanceNote").textContent = `${new Set(attendanceRows.map((row) => row.staff_id || row.staff_name)).size} ажилтан`;
  $("ovSub").textContent = overviewYear === "all" ? "Бүх хугацааны нэгдсэн үзүүлэлт" : `${overviewYear} оны борлуулалт, ирцийн үзүүлэлт`;

  drawChart(rows);
  renderTop(rows);
  renderOverviewStaff(rows, attendanceRows);
}

function drawBars(svg, buckets) {
  svg.innerHTML = "";
  const NS = "http://www.w3.org/2000/svg";
  const W = 720, H = 210, padL = 8, padB = 26, padT = 12;
  const max = Math.max(1, ...buckets.map((b) => b.value));
  const bw = (W - padL * 2) / Math.max(1, buckets.length);

  /* a unique gradient per chart: a shared id resolves to the copy inside
     the hidden view, which Chrome then refuses to paint with */
  const gid = "barGrad-" + (svg.id || "x");
  const defs = document.createElementNS(NS, "defs");
  defs.innerHTML =
    '<linearGradient id="' + gid + '" x1="0" y1="0" x2="0" y2="1">' +
    '<stop offset="0%" stop-color="#b3e2ff"/><stop offset="100%" stop-color="#1a7fc4"/></linearGradient>';
  svg.appendChild(defs);

  for (let g = 0; g <= 3; g++) {
    const y = padT + ((H - padT - padB) / 3) * g;
    const line = document.createElementNS(NS, "line");
    line.setAttribute("x1", padL); line.setAttribute("x2", W - padL);
    line.setAttribute("y1", y); line.setAttribute("y2", y);
    line.setAttribute("class", "grid");
    svg.appendChild(line);
  }

  const every = buckets.length > 24 ? Math.ceil(buckets.length / 12) : 1;
  buckets.forEach((b, i) => {
    const h = Math.max(2, ((H - padT - padB) * b.value) / max);
    const x = padL + i * bw + bw * 0.22;
    const y = H - padB - h;
    const r = document.createElementNS(NS, "rect");
    r.setAttribute("x", x); r.setAttribute("y", y);
    r.setAttribute("width", Math.max(1.5, bw * 0.56)); r.setAttribute("height", h);
    r.setAttribute("rx", Math.min(5, bw * 0.28));
    r.setAttribute("class", "bar");
    r.setAttribute("fill", "url(#" + gid + ")");
    const title = document.createElementNS(NS, "title");
    title.textContent = b.label + " · " + money(b.value);
    r.appendChild(title);
    svg.appendChild(r);

    if (i % every === 0) {
      const t = document.createElementNS(NS, "text");
      t.setAttribute("x", padL + i * bw + bw / 2);
      t.setAttribute("y", H - 8);
      t.setAttribute("text-anchor", "middle");
      t.textContent = b.label;
      svg.appendChild(t);
    }
  });
}

function drawChart(rows) {
  const svg = $("revChart");
  const buckets = [];
  if (overviewYear === "all") {
    availableYears().slice().reverse().forEach((year) => {
      const value = salesInYear(year).reduce((sum, row) => sum + rowTotal(row), 0);
      buckets.push({ label: year, value });
    });
    $("chartTitle").textContent = "Жилийн борлуулалт";
  } else {
    for (let month = 0; month < 12; month++) {
      const key = `${overviewYear}-${String(month + 1).padStart(2, "0")}`;
      const value = rows.filter((row) => String(row.sale_date || "").slice(0, 7) === key)
        .reduce((sum, row) => sum + rowTotal(row), 0);
      buckets.push({ label: month + 1 + "-р", value });
    }
    $("chartTitle").textContent = `${overviewYear} оны сарын борлуулалт`;
  }

  drawBars(svg, buckets);
  const total = buckets.reduce((s, b) => s + b.value, 0);
  $("chartNote").textContent = `Нийт: ${money(total)}`;
}

function renderTop(rows) {
  const body = $("topBody");
  body.innerHTML = "";
  const agg = {};
  rows.forEach((b) => {
    const key = b.services || "Тодорхойгүй";
    agg[key] = agg[key] || { n: 0, sum: 0 };
    agg[key].n++;
    agg[key].sum += rowTotal(b);
  });
  const entries = Object.entries(agg).sort((a, b) => b[1].sum - a[1].sum).slice(0, 8);

  if (!entries.length) {
    body.innerHTML = '<tr><td colspan="3"><div class="empty">Борлуулалт алга байна.</div></td></tr>';
    return;
  }
  entries.forEach(([name, v]) => {
    const tr = document.createElement("tr");
    tr.appendChild(cell(name, "t-strong"));
    tr.appendChild(cell(v.n, "t-mono"));
    tr.appendChild(cell(money(v.sum), "t-mono"));
    body.appendChild(tr);
  });
}

function renderOverviewStaff(salesRows, attendanceRows) {
  const body = $("ovStaffBody");
  if (!body) return;
  const entries = cache.staff.map((staff) => {
    const names = [staff.name, ...(staff.aliases || [])].map((name) => String(name || "").trim().toLowerCase()).filter(Boolean);
    const staffSales = salesRows.filter((sale) => Number(sale.staff_id) === Number(staff.id) || (!sale.staff_id && names.includes(String(sale.therapist || "").trim().toLowerCase())));
    const staffAttendance = attendanceRows.filter((row) => Number(row.staff_id) === Number(staff.id) || (!row.staff_id && names.includes(String(row.staff_name || "").trim().toLowerCase())));
    return {
      name: staff.name,
      count: staffSales.length,
      revenue: staffSales.reduce((sum, sale) => sum + rowTotal(sale), 0),
      days: staffAttendance.length,
    };
  }).filter((row) => row.count || row.days).sort((a, b) => b.revenue - a.revenue);

  body.innerHTML = "";
  $("ovStaffNote").textContent = `${entries.length} ажилтны үзүүлэлт`;
  if (!entries.length) {
    body.innerHTML = '<tr><td colspan="4"><div class="empty">Энэ хугацаанд ажилтны үзүүлэлт алга.</div></td></tr>';
    return;
  }
  entries.forEach((row) => {
    const tr = document.createElement("tr");
    tr.appendChild(cell(row.name, "t-strong"));
    tr.appendChild(cell(row.count, "t-mono"));
    tr.appendChild(cell(money(row.revenue), "t-mono t-strong"));
    tr.appendChild(cell(`${row.days} өдөр`, "t-mono"));
    body.appendChild(tr);
  });
}

/* ══════════════════════════════════════════════════════════════
   BOOKINGS
   ══════════════════════════════════════════════════════════════ */
const todayFinanceEnabled = () => window.CRYO_ENABLE_VISIT_MONEY === true;
const todayMoneyPending = new Map();
async function todayMoneyRequest(body){
  const subject=body.receivable_id ?? body.collection_id ?? body.booking_id ?? body.booking_ids?.join(',');
  const key=['cryoMoney',me?.id||'signedin',body.staff_id||'admin',body.action,subject].join('.');
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(body)));
  const fingerprint=Array.from(new Uint8Array(bytes)).map(b=>b.toString(16).padStart(2,'0')).join('');
  let pending=todayMoneyPending.get(key);
  try{pending ||= JSON.parse(sessionStorage.getItem(key)||'null');}catch{}
  if(pending && pending.fingerprint!==fingerprint)throw Error('Өмнөх төлөлт баталгаажаагүй. Давхар бүртгэхгүйн тулд өмнөх дүнгээр дахин шалгана уу.');
  pending ||= {id:crypto.randomUUID(),fingerprint};
  todayMoneyPending.set(key,pending);
  try{sessionStorage.setItem(key,JSON.stringify(pending));}catch{}
  const clear=()=>{todayMoneyPending.delete(key);try{sessionStorage.removeItem(key);}catch{}};
  const {action,...fields}=body;
  const grouped=action==='group';
  const result=await sb.rpc(grouped?'cryo_receivable_group':'cryo_receivable_event',{p_event:{...fields,...(grouped?{}:{action}),request_id:pending.id}});
  if(!result.error||/^[A-Z0-9]{5}$/.test(result.error.code||''))clear();
  if(!result.error)todayReportCache=null;
  if(result.error)throw result.error;
  return result.data;
}
let todayClaims=new Map();
let todayClaimsActor=null;
let todayMoneySequence=0;
function renderTodayMoney(){
  const panel=$("todayMoney"), list=$("todayMoneyList"), hint=$("todayMoneyStatus");
  if(!panel||!list||!hint)return;
  const actor=bookingEmployee();
  const scope=actor?.id??(isAdminUser()?'admin':null);
  if(todayClaimsActor!==scope){todayClaims=new Map(); list.replaceChildren(); ++todayMoneySequence;}
  if(scope===null){hint.textContent='Авлага харахын тулд бүртгэх ажилтнаа сонгоно уу.';return;}
  const load=async()=>{
    const seq=++todayMoneySequence;
    hint.textContent='Авлага, төлөлт шалгаж байна…';
    const {data,error}=await sb.rpc('cryo_receivable_list',{p_staff_id:actor?.id||null,p_limit:100});
    if(seq!==todayMoneySequence)return;
    if(error){hint.textContent='Авлага уншиж чадсангүй. '+(error.message||'');return;}
    const claims=Array.isArray(data)?data:[];
    todayClaims=new Map(claims.map(x=>[Number(x.booking_id),x]));
    todayClaimsActor=scope;
    draw(claims);
    renderBookings();
  };
  const E=(tag,value,cls)=>{const e=document.createElement(tag);e.textContent=value;if(cls)e.className=cls;return e;};
  const input=(label,type='number')=>{
    const field=E('label',label+' '), control=document.createElement('input');
    control.type=type;control.className='ctl';
    if(type==='number'){control.min='0';control.step='1';control.value='0';control.inputMode='numeric';}
    field.append(control);return [field,control];
  };
  const tenderForm=(label,base,limit)=>{
    const detail=document.createElement('details');detail.append(E('summary',label));
    const form=document.createElement('form'), fields={};form.className='today-tender';
    for(const [key,word] of [['cash','Бэлэн ₮'],['khan','Хаан ₮'],['golomt','Голомт ₮']]){
      const [f,c]=input(word);if(limit){c.max=String(limit[key]);c.disabled=limit[key]===0;}
      form.append(f);fields[key]=c;
    }
    let reason=null;
    if(base.action==='refund'){const [f,c]=input('Буцаалтын шалтгаан','text');reason=c;c.maxLength=200;c.required=true;form.append(f);}
    const save=E('button','Баталгаажуулах','btn-sm primary');save.type='submit';form.append(save);
    form.onsubmit=async e=>{
      e.preventDefault();
      const values=Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,Number(v.value)]));
      if(Object.values(values).some(v=>!Number.isSafeInteger(v)||v<0)||Object.values(values).reduce((a,b)=>a+b,0)<=0){hint.textContent='Дор хаяж нэг сувгаар бүхэл дүн оруулна уу.';return;}
      const body={...base,...values,staff_id:actor?.id||null,...(reason?{reason:reason.value.trim()}:{})};
      save.disabled=true;
      try{
        await todayMoneyRequest(body);
        await load();
        hint.textContent=base.action==='refund'?'Буцаалтыг анхны төлбөртэй холбож бүртгэлээ. Үйлчилгээ өөрчлөгдөөгүй.':'Төлөлт бүртгэгдлээ. Үйлчилгээ дахин нэмэгдээгүй.';
      }catch(error){hint.textContent=error.message||'Хадгалж чадсангүй.';save.disabled=false;}
    };
    detail.append(form);return detail;
  };
  const draw=claims=>{
    list.replaceChildren();
    if(!claims.length){hint.textContent='Шинэ авлага, түүнтэй холбоотой төлөлт алга.';return;}
    hint.textContent='Сүүлийн бүртгэлүүд. Хуучин нэхэмжлэлийг автоматаар аваагүй.';
    const term=$("todayMoneySearch")?.value?.trim()||'';
    for(const x of claims){
      if(term&&!matchesName(x.customer_label,term)&&!matchesName(x.payer_label||'',term)&&!String(x.booking_ref||'').toLowerCase().includes(term.toLowerCase()))continue;
      const row=E('article','','today-visit');
      const body=E('div','','today-visit-body');
      body.append(E('strong',x.customer_label||'Үйлчлүүлэгч'),E('p',x.opened_on+' · '+(x.booking_ref||'')+' · Үлдэгдэл '+money(x.open_amount),'page-sub'));
      if(x.payer_type==='organization')body.append(E('p','Төлөгч байгууллага: '+x.payer_label+(x.invoice_ref?' · Нэхэмжлэх № '+x.invoice_ref:''),'page-sub'));

      if(Number(x.open_amount)>0)body.append(tenderForm('Авлага төлөлт бүртгэх',{action:'collect',receivable_id:x.receivable_id}));
      if(isAdminUser())for(const c of x.collections||[]){
        const limit={cash:Number(c.refundable_cash),khan:Number(c.refundable_khan),golomt:Number(c.refundable_golomt)};
        if(Object.values(limit).some(v=>v>0))body.append(tenderForm('Төлөлтийн буцаалт · '+c.event_date+' · '+money(Number(c.cash)+Number(c.khan)+Number(c.golomt)),{action:'refund',collection_id:c.collection_id},limit));
      }
      row.append(body);list.append(row);
    }
    if(!list.children.length)hint.textContent='Хайлтад тохирох авлага алга.';
  };
  $("todayMoneyRefresh").onclick=load;
  $("todayMoneySearch").oninput=()=>draw([...todayClaims.values()]);
  panel.ontoggle=()=>{if(panel.open)load();};
  if(panel.open&&todayClaimsActor!==scope)load();
}

let cryoOpsSeq=0;
const cryoOpsInFlight=new Map();
const cryoOpsFields={
 nitrogen:[['cylinders','Савны тоо','count',1],['liters','Литр','decimal',1],['fill','Дүүргэлт','text'],['pressure_reading','Даралтын уншилт, нэгж','text'],['ended_at','Дууссан өдөр, цаг','datetime-local'],['people_total','Үйлчлүүлсэн хүний тоо','count'],['note','Тэмдэглэл','text']],
 oxygen_in:[['cylinders','Ирсэн савны тоо','count',1],['liters','Литр','decimal'],['reference','Савны дугаар / тэмдэглэгээ','text'],['cart','Тэргэнцэр','text'],['note','Тэмдэглэл','text']],
 oxygen_out:[['cylinders','Буцаасан савны тоо','count',1],['liters','Литр','decimal'],['reference','Савны дугаар / тэмдэглэгээ','text'],['destination','Хаашаа явуулсан','text',1],['cart','Тэргэнцэр','text'],['note','Тэмдэглэл','text']],
 supplies:[['reductor','Редуктор','count'],['tube','Гуурс','count'],['pants','Нэг удаагийн өмд','count'],['liner','Нэг удаагийн дэвсгэр','count'],['slippers','Углааш (хос)','count'],['note','Тэмдэглэл','text']]
};
const cryoOpsKind={clean_done:'Цэвэрлэгээ хийсэн',clean_issue:'Цэвэрлэгээний асуудал',nitrogen:'Азотын бүртгэл',oxygen_in:'Хүчилтөрөгчийн сав ирсэн',oxygen_out:'Хүчилтөрөгчийн сав буцаасан',supplies:'Дагалдах материал',correction:'Засварын тэмдэглэл'};
function renderCryoOps(){
 const host=$("todayOps");if(!host)return;
 host.hidden=window.CRYO_ENABLE_SHIFT_OPS!==true;
 if(host.hidden)return;
 const today=bookingDateToday(), admin=isAdminUser(), person=$("cryoOpsActor"), day=$("cryoOpsDate");
 const values=cache.staff.filter(s=>s.active);
 if(admin){
   const chosen=person.value;
   person.replaceChildren(new Option('Ажилтан сонгох',''));
   values.forEach(s=>person.add(new Option(s.name,String(s.id))));
   person.value=chosen;
 }
 $("cryoOpsActorField").hidden=!admin;
 $("cryoOpsDateField").hidden=!admin;
 day.value ||= today;day.max=today;
 if(!admin)day.value=today;
 const mk=(tag,t,cls)=>{const a=document.createElement(tag);a.textContent=t;if(cls)a.className=cls;return a;};
 const say=t=>{$("cryoOpsStatus").textContent=t;};
 const actor=()=>admin?(Number(person.value)||bookingEmployee()?.id||null):(bookingEmployee()?.id||null);
 const fieldList=$("cryoOpsFields"), action=$("cryoOpsKind");
 const makeFields=()=>{
   fieldList.replaceChildren();
   for(const [key,label,type,required] of cryoOpsFields[action.value]||[]){
    const parent=mk('label',label+' '), input=document.createElement('input');
    input.dataset.key=key;input.dataset.type=type;input.type=['count','decimal'].includes(type)?'number':type;
    input.className='ctl';input.required=!!required;
    if(input.type==='number'){input.min=required?'0.001':'0';input.step=type==='count'?'1':'0.001';if(required&&type==='count')input.min='1';}
    else if(type==='text')input.maxLength=300;
    parent.append(input);fieldList.append(parent);
   }
 };
 const record=async(kind,payload,button)=>{
   if(day.value!==today){say('Өнөөдрийн огноогоор шинэ бүртгэл хийнэ.');return false;}
   if(!actor()){say('Бүртгэх ажилтнаа сонгоно уу.');return false;}
   const body={staff_id:actor(),kind,payload,event_day:today};
   const slot=[body.staff_id,kind,payload.item||'op'].join(':');
   const sig=JSON.stringify(body);
   const prev=cryoOpsInFlight.get(slot);
   if(prev&&prev.sig!==sig){say('Өмнөх бичлэг баталгаажаагүй. Өмнөх мэдээллээ дахин илгээнэ үү.');return false;}
   const request=prev?.request||crypto.randomUUID();
   cryoOpsInFlight.set(slot,{request,sig});button.disabled=true;
   try{
    const {data,error}=await sb.rpc('cryo_ops_record',{p:{...body,request_id:request}});
    if(error){if(/^[A-Z0-9]{5}$/.test(error.code||''))cryoOpsInFlight.delete(slot);throw error;}
    cryoOpsInFlight.delete(slot);await load();
    say(data?.repeat?'Өмнө нь бүртгэгдсэн байна. Давхар бүртгээгүй.':'Бүртгэл хадгалагдлаа.');
    return true;
   }catch(error){say(error.message||'Хадгалж чадсангүй.');return false;}
   finally{button.disabled=false;}
 };
 const load=async()=>{
   const token=++cryoOpsSeq,list=$("cryoOpsChecklist"), logs=$("cryoOpsLog");
   if(!admin&&!actor()){list.replaceChildren();logs.replaceChildren();say('Дээрээс бүртгэх ажилтнаа сонгоно уу.');return;}
   say('Бүртгэл уншиж байна…');
   try{
    const {data,error}=await sb.rpc('cryo_ops_day',{p_day:day.value,p_staff_id:admin?null:actor()});
    if(token!==cryoOpsSeq)return;
    if(error)throw error;
    if(!Array.isArray(data?.template))throw Error('Бүртгэл уншигдсангүй.');
    list.replaceChildren();logs.replaceChildren();
    const done=new Map((data.events||[]).filter(e=>e.kind==='clean_done').map(e=>[e.payload.item,e]));
    const issues=new Set((data.events||[]).filter(e=>e.kind==='clean_issue').map(e=>e.payload.item));
    const zones=new Map();
    for(const x of data.template){
      if(!zones.has(x.area)){
       const div=mk('section','','ops-zone');div.append(mk('h4',x.area));zones.set(x.area,div);list.append(div);
      }
      const row=mk('div','','today-visit'), status=done.get(x.id), title=mk('div',x.label,'today-visit-body');
      if(status)title.append(mk('p','Хийсэн · '+status.staff,'page-sub'));
      if(issues.has(x.id))title.append(mk('p','Асуудал тэмдэглэсэн','today-warning'));
      row.append(title);
      if(day.value===today){
       if(!status){
        const yes=mk('button','Хийсэн','btn-sm ghost');yes.type='button';yes.setAttribute('aria-label',x.label+' хийсэн');
        yes.onclick=()=>record('clean_done',{item:x.id},yes);row.append(yes);
       }
       const more=document.createElement('details'), label=mk('summary','Асуудал');
       const form=document.createElement('form'), text=document.createElement('input');text.className='ctl';text.required=true;text.maxLength=300;text.setAttribute('aria-label',x.label+' асуудал');
       const send=mk('button','Мэдээлэх','btn-sm primary');send.type='submit';
       form.append(text,send);form.onsubmit=e=>{e.preventDefault();void record('clean_issue',{item:x.id,note:text.value.trim()},send);};
       more.append(label,form);row.append(more);
      }
      zones.get(x.area).append(row);
    }
    $("cryoOpsCount").textContent=done.size+' / '+data.template.length+' тэмдэглэсэн';
    for(const e of data.events||[]){
     if(e.kind==='clean_done')continue;
     const card=mk('div','','today-visit');const text=mk('div','','today-visit-body');
     const time=new Intl.DateTimeFormat('mn-MN',{timeZone:'Asia/Ulaanbaatar',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(e.created_at));
     text.append(mk('strong','#'+e.id+' · '+(cryoOpsKind[e.kind]||e.kind)+' · '+time+' · '+e.staff));
     const item=data.template.find(x=>x.id===e.payload.item);
     const names=Object.fromEntries((cryoOpsFields[e.kind]||[]).map(([k,label])=>[k,label]));
     text.append(mk('p',[...(item?[item.label]:[]),...Object.entries(e.payload).filter(([key])=>key!=='item').map(([k,v])=>(names[k]||({note:'Тэмдэглэл',event_id:'Хамаарах бичлэг'}[k]||k))+': '+v)].join(' · '),'page-sub'));
     card.append(text);logs.append(card);
    }
    if(!logs.children.length)logs.append(mk('p','Асуудал, сав, материалын бичлэг алга.','page-sub'));
    $("cryoOpsEntry").hidden=day.value!==today;
    say('');
   }catch(error){if(token===cryoOpsSeq){list.replaceChildren();logs.replaceChildren();say(error.message||'Уншиж чадсангүй.');}}
 };
 action.onchange=makeFields;
 if(!fieldList.children.length)makeFields();
 $("cryoOpsEntry").onsubmit=async e=>{
   e.preventDefault();const vals={};
   for(const f of fieldList.querySelectorAll('input'))if(f.value.trim()!=='')vals[f.dataset.key]=f.type==='number'?Number(f.value):f.value.trim();
   if(await record(action.value,vals,$("cryoOpsSave"))){makeFields();}
 };
 $("cryoOpsRefresh").onclick=load;
 day.onchange=load;
 person.onchange=load;
 host.ontoggle=()=>{if(host.open)load();};
}

function todayVisitStage(group, claims) {
  const unfinished = group.filter(row => row.status === "pending" || row.status === "confirmed");
  if (unfinished.some(row => row.arrived_at)) return "service";
  if (unfinished.length) return "waiting";
  if (group.some(row => {
    const claim = claims.get(Number(row.id));
    return claim ? Number(claim.open_amount) > 0 : row.status === "done" && row.booking_kind !== "package" && row.payment_status !== "paid";
  })) return "payment";
  return "done";
}

function startTodayBooking(mode) {
  const note = $("todayFeedback"), date = $("bkScheduleDate"), recipient = $("bkNewRecipient");
  if (bookingsLoadState !== "ready") return;
  if (isSharedStaffAccount() && !bookingEmployee()) {
    note.textContent = "Эхлээд бүртгэх ажилтнаа сонгоно уу.";
    $("sharedStaffSelect")?.focus();
    return;
  }
  if (bkSelectedSlots.length) {
    note.textContent = "Өмнөх цагийн сонголт хадгалагдаагүй. Эхлээд бүртгэх эсвэл болихыг сонгоно уу.";
    $("bkNewForm")?.scrollIntoView({block:"start"});
    $("bkNewSave")?.focus();
    return;
  }
  date.value = bookingDateToday();
  recipient.value = mode;
  renderBookingSelection();
  renderBookingSchedule();
  $("bkSchedulePanel")?.scrollIntoView({block:"start"});
  $("bkScheduleTitle")?.focus({preventScroll:true});
}

function renderTodayDesk({listOnly=false}={}) {
  const root=$("todayDesk"), list=$("todayList"), search=$("todaySearch"), note=$("todayFeedback");
  if (!root || !list || !search || !note) return;
  const stages=$("todayStages"), retry=$("todayRetry"), fresh=$("todayNewBooking"), walkIn=$("todayWalkIn");
  if (!search.dataset.ready) {
    search.dataset.ready='1';
    search.addEventListener('input',()=>renderTodayDesk({listOnly:true}));
    stages?.addEventListener('click',event=>{
      const target=event.target.closest('[data-stage]'); if(!target)return;
      todayStage=target.dataset.stage; renderTodayDesk({listOnly:true});
    });
    if(fresh)fresh.onclick=()=>startTodayBooking("person");
    if(walkIn)walkIn.onclick=()=>startTodayBooking("walk_in");
    if(retry)retry.onclick=async()=>{
      retry.disabled=true;
      try {
        const result=await fetchAll(()=>sb.from("bookings").select("*").order("id"));
        if(result.error) throw result.error;
        cache.bookings=result.data||[]; bookingsLoadState="ready"; note.textContent="";
        renderBookings();renderOverview();
      } catch { note.textContent="Цагийн жагсаалт уншигдсангүй. Түр хүлээгээд дахин оролдоно уу."; }
      finally { retry.disabled=false; }
    };
  }
  const intakeActor=$("todayIntakeActor");
  if(!listOnly){
    renderCryoOps();
    $("todayMoney").hidden=!todayFinanceEnabled();
    if(todayFinanceEnabled())renderTodayMoney();
    if(intakeActor){
      const fallback=isAdminUser()&&!bookingEmployee();
      $("todayIntakeActorField").hidden=!fallback;
      if(fallback){
        const before=intakeActor.value;
        intakeActor.replaceChildren(new Option('Сонгох',''));
        cache.staff.filter(x=>x.active).forEach(x=>intakeActor.add(new Option(x.name,String(x.id))));
        intakeActor.value=before;
      }
    }
  }
  if(fresh)fresh.disabled=bookingsLoadState!=="ready";
  if(walkIn)walkIn.disabled=bookingsLoadState!=="ready";
  if(retry)retry.hidden=bookingsLoadState!=="error";
  list.replaceChildren();
  const today=bookingDateToday();
  if($("todayDate"))$("todayDate").textContent=today.replaceAll('-','.');
  if(bookingsLoadState!=="ready"){
    const state=document.createElement('p');state.className='page-sub';state.textContent=bookingsLoadState==="loading"?"Өнөөдрийн цагийг уншиж байна…":"Өнөөдрийн цагийг уншиж чадсангүй. Дахин унших товчийг дарна уу.";
    list.append(state);if(stages)stages.hidden=true;return;
  }
  if(stages)stages.hidden=false;
  const slots=cache.bookings.filter(b=>b.booked_date===today && b.status!=='cancelled');
  const grouped=new Map();
  for (const b of slots) {
    const key=b.booking_group ? JSON.stringify([b.booking_group,b.team_id??null,nameKey(b.customer_name),normalizePhone(b.phone)]) : 'slot:'+b.id;
    if(!grouped.has(key)) grouped.set(key,[]);
    grouped.get(key).push(b);
  }
  const close=$("todayClose");
  if(!listOnly && close && isAdminUser()){
    close.hidden=false;
    const ledger=cache.sales.filter(x=>x.sale_date===today&&!x.archived_at&&isReportableSale(x));
    const sum=field=>ledger.reduce((n,r)=>n+(Number(r[field])||0),0);
    const cash=sum('cash'),khan=sum('khan'),golomt=sum('golomt'),refund=sum('refund');
    $("todayCash").textContent=[['Бэлэн',cash],['Хаан',khan],['Голомт',golomt],['Буцаалт',refund],['Цэвэр орсон мөнгө',cash+khan+golomt-refund]].map(([k,v])=>k+' '+money(v)).join(' · ');
    const refreshClose=async()=>{
      if(!close.open||!todayFinanceEnabled())return;
      const {data,error}=await sb.rpc('cryo_receivable_day',{p_day:today,p_staff_id:null});
      const out=$("todayReceivableClose");
      out.textContent=!error&&data?('Өдрийн нийт цэвэр мөнгө '+money(cash+khan+golomt-refund+Number(data.net_collected))+' · Шинэ төлөлтийн бүртгэлээс '+money(data.net_collected)+' · Үлдсэн шинэ авлага '+money(data.open_amount)+' · Бэлэн '+money(data.cash)+' · Хаан '+money(data.khan)+' · Голомт '+money(data.golomt)+' · Буцаалт '+money(Number(data.refund_cash)+Number(data.refund_khan)+Number(data.refund_golomt))):'Шинэ авлагын тайлан уншигдсангүй.';
    };
    close.ontoggle=refreshClose;
    if(close.open)void refreshClose();
    $("todayNonCash").textContent=[['Нэхэмжлэх',sum('invoice')],['Бартер',sum('barter')],['Дотоод',sum('internal_amount')]].map(([k,v])=>k+' '+money(v)).join(' · ')+' · Банкны хуулгаар тулгаагүй ERP дүн';
  } else if(!listOnly && close) close.hidden=true;
  const q=search.value.trim(), phone=normalizePhone(q);
  const firms=cache.staff.filter(s=>s.active);
  const rowList=[...grouped.values()].map(g=>g.sort((a,b)=>String(a.starts_at).localeCompare(String(b.starts_at))));
  rowList.sort((a,b)=>String(a[0].starts_at).localeCompare(String(b[0].starts_at)));
  const stageLabels={waiting:"Ирэх",service:"Үйлчилгээ хүлээж буй",payment:"Төлбөр шалгах",done:"Дууссан"};
  if(stages)stages.querySelectorAll('[data-stage]').forEach(button=>{
    const stage=button.dataset.stage;
    button.querySelector('span').textContent=String(stage==="all"?rowList.length:rowList.filter(group=>todayVisitStage(group,todayClaims)===stage).length);
    button.classList.toggle('on',stage===todayStage);button.setAttribute('aria-pressed',String(stage===todayStage));
  });
  const mk=(tag,t,cl)=>{const x=document.createElement(tag);x.textContent=t;if(cl)x.className=cl;return x;};
  const btn=(t,click)=>{const x=mk('button',t,'btn-sm ghost');x.type='button';x.onclick=click;return x;};
  for (const group of rowList) {
    const b=group[0], who=b.customer_name||'Нэргүй', stage=todayVisitStage(group,todayClaims);
    if(todayStage!=='all'&&stage!==todayStage)continue;
    const refMatch=group.some(x=>[x.ref,x.booking_group].some(v=>String(v||'').toLowerCase().includes(q.toLowerCase())));
    if(q && !refMatch && !matchesName(who,q) && !(phone && normalizePhone(b.phone).includes(phone))) continue;
    const card=mk('article','','today-visit reception-visit'), h=mk('div','','today-visit-body');
    card.dataset.stage=stage; h.append(mk('span',stageLabels[stage],'reception-badge'));
    h.append(mk('strong', [b.booked_time,who].filter(Boolean).join(' · ')),
      mk('div', bookingUsage(group,cache.services).label || group.map(x=>x.service||'Үйлчилгээ').join(' + '),'page-sub'));
    const actions=mk('div','','today-visit-actions');
    const confirmed=group.filter(x=>x.status==='confirmed'), unpaid=group.filter(x=>x.booking_kind!=='package' && x.payment_status!=='paid' && !todayClaims.has(Number(x.id)));
    const olderClaim=group.map(x=>todayClaims.get(Number(x.id))).find(Boolean);
    const packages=confirmed.filter(x=>x.booking_kind==='package'), unresolved=packages.filter(x=>!x.package_contract_id);
    const pending=group.filter(x=>x.status==='pending').length;
    const arrived=group.filter(x=>x.arrived_at).length;
    const intake=group.filter(x=>x.status==='pending'||x.status==='confirmed');
    h.append(mk('span',(group[0].ref||'')+(arrived?' · Ирсэн '+arrived:'')+'','page-sub'));
    if(intake.some(x=>!x.arrived_at)){
      const accept=btn('Ирсэн гэж бүртгэх',async()=>{
        const employee=bookingEmployee(), actor=employee?.id||(isAdminUser()?Number(intakeActor?.value):null);
        if(!actor){note.textContent='Хүлээн авсан ажилтнаа сонгоно уу.';intakeActor?.focus();return;}
        accept.disabled=true;
        try{
          const {data,error}=await sb.rpc('cryo_arrive_visit',{p_ids:intake.map(x=>x.id),p_actor:actor});
          if(error)throw error;
          applyCheckoutResult(data);renderBookings();renderOverview();
          note.textContent='Ирснийг бүртгэлээ. Мөнгө, багцын эрх өөрчлөгдөөгүй.';
        }catch(error){note.textContent=error.message||'Ирснийг хадгалж чадсангүй.';accept.disabled=false;}
      });
      accept.className="btn-sm primary"; actions.append(accept);
    }
    h.append(mk('span',[confirmed.length ? confirmed.length+' баталгаажсан':'', group.length-confirmed.length-pending>0 ? group.length-confirmed.length-pending+' дууссан':'',pending ? pending+' хүлээгдэж буй':''].filter(Boolean).join(' · '),'page-sub'));
    if(unpaid.length) {
      const pay=btn('Төлбөр бүртгэх',()=>openBookingPayment(unpaid[0],unpaid));
      if(stage==='payment')pay.className='btn-sm primary';
      if(stage==='waiting'){
        const advance=document.createElement('details');advance.append(mk('summary','Урьдчилгаа / төлбөр'),pay);actions.append(advance);
      }else actions.append(pay);
    }
    if(olderClaim) actions.append(btn(olderClaim.open_amount>0?'Авлага '+money(olderClaim.open_amount):'Авлага төлөгдсөн',()=>{
      $("todayMoney").open=true; $("todayMoneySearch").value=olderClaim.booking_ref||who;
      $("todayMoneyRefresh").click(); $("todayMoney").scrollIntoView({block:'nearest'});
    }));
    if(todayFinanceEnabled() && unpaid.length===group.length && (group.length===1||b.booking_group) &&
       group.every(x=>x.status==='done'&&!x.team_id&&!Number(x.deposit||0)&&!cache.sales.some(s=>Number(s.booking_id)===Number(x.id)))){
      const grouped=group.length>1, ids=group.map(x=>Number(x.id)).sort((a,b)=>a-b);
      const draft=(actor,action,values={})=>grouped
        ? {action:'group',booking_ids:ids,staff_id:actor?.id||null,cash:0,khan:0,golomt:0,...values}
        : {action,booking_id:b.id,staff_id:actor?.id||null,...values};
      const amount=bookingUsage(group,cache.services).total;
      const openClaim=btn('Авлагаар бүртгэх',async()=>{
        const actor=bookingEmployee();
        if(!actor&&!isAdminUser()){note.textContent='Бүртгэх ажилтнаа сонгоно уу.';return;}
        if(!confirm(who+' · '+money(amount)+'-ийг авлагаар бүртгэх үү? Одоо орсон мөнгө гэж тооцохгүй.'))return;
        openClaim.disabled=true;
        try{
          await todayMoneyRequest(draft(actor,'open'));
          $("todayMoney").open=true; $("todayMoneySearch").value=b.ref||who;
          $("todayMoneyRefresh").click();
          note.textContent='Авлага бүртгэгдлээ. Шинэ орлого нэмэгдээгүй.';
        }catch(error){note.textContent=error.message||'Авлага хадгалсангүй.';openClaim.disabled=false;}
      });
      actions.append(openClaim);
      if(isAdminUser()&&!grouped){
        const organization=document.createElement('details');
        organization.append(mk('summary','Байгууллагын авлага'));
        const orgForm=document.createElement('form');orgForm.className='today-tender';
        const field=(caption,len)=>{
          const label=mk('label',caption+' '), el=document.createElement('input');
          el.type='text';el.className='ctl';el.required=true;el.maxLength=len;
          label.append(el);orgForm.append(label);return el;
        };
        const payer=field('Төлөгч байгууллага',150), invoice=field('Нэхэмжлэхийн дугаар',100);
        const orgSave=mk('button','Авлага хадгалах','btn-sm primary');orgSave.type='submit';orgForm.append(orgSave);
        organization.append(orgForm,mk('p','Баримт бичгийн дугаарыг бүртгэнэ. Мөнгө орсон гэж тооцохгүй.','page-sub'));
        orgForm.onsubmit=async e=>{
          e.preventDefault();if(!payer.value.trim()||!invoice.value.trim())return;
          if(!confirm(payer.value.trim()+' байгууллагад '+money(amount)+' авлага бүртгэх үү?'))return;
          orgSave.disabled=true;
          try{
            await todayMoneyRequest({action:'open_organization',booking_id:b.id,staff_id:null,payer_label:payer.value.trim(),invoice_ref:invoice.value.trim()});
            $("todayMoney").open=true;$("todayMoneySearch").value=b.ref||who;$("todayMoneyRefresh").click();
            note.textContent='Байгууллагын авлага бүртгэгдлээ. Орлого нэмэгдээгүй.';
          }catch(error){note.textContent=error.message||'Авлага хадгалагдсангүй.';orgSave.disabled=false;}
        };
        actions.append(organization);
      }

      const receipt=document.createElement('details');
      receipt.append(mk('summary',(grouped?'Нэгтгэн мөнгө авах':'Мөнгө авах')+' · '+money(amount)));
      const form=document.createElement('form');form.className='today-tender';
      const fields={};
      for(const [key,label] of [['cash','Бэлэн ₮'],['khan','Хаан ₮'],['golomt','Голомт ₮']]){
        const f=mk('label',label+' '), input=document.createElement('input');
        input.className='ctl';input.type='number';input.min='0';input.max=String(amount);input.step='1';input.inputMode='numeric';input.value='0';
        f.append(input);fields[key]=input;form.append(f);
      }
      const save=mk('button','Орсон мөнгө хадгалах','btn-sm primary');save.type='submit';form.append(save);
      const due=mk('p','Дутуу төлбөл үлдсэн дүн авлагад үлдэнэ.','page-sub');receipt.append(form,due);
      form.onsubmit=async e=>{
        e.preventDefault();
        const actor=bookingEmployee();
        if(!actor&&!isAdminUser()){note.textContent='Бүртгэх ажилтнаа сонгоно уу.';return;}
        const values=Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,Number(v.value)]));
        const paid=Object.values(values).reduce((a,b)=>a+b,0);
        if(Object.values(values).some(x=>!Number.isSafeInteger(x)||x<0)||paid<=0||paid>amount){note.textContent='Дүн 0-ээс их, '+money(amount)+'-өөс хэтрэхгүй байна.';return;}
        if(paid<amount&&!confirm(money(paid)+' орсныг, '+money(amount-paid)+' авлага үлдсэнийг бүртгэх үү?'))return;
        const body=draft(actor,'open_collect',values);
        save.disabled=true;
        try{
          const data=await todayMoneyRequest(body);
          $("todayMoney").open=true; $("todayMoneySearch").value=b.ref||who;
          $("todayMoneyRefresh").click();
          note.textContent='Төлөлт бүртгэгдлээ. Үлдсэн авлага '+money(data?.open_balance??(amount-paid))+'.';
        }catch(error){note.textContent=error.message||'Төлөлтийг хадгалсангүй.';save.disabled=false;}
      };
      actions.append(receipt);
    }
    if(confirmed.length) {
      const details=document.createElement('details'), s=mk('summary',stage==='waiting'?'Ирэлтгүйгээр дуусгах':'Үйлчилгээ дуусгах');
      if(stage==='service')details.className='reception-next';
      const box=mk('div','','today-visit-actions'), pick=document.createElement('select');
      pick.className='ctl sm';pick.setAttribute('aria-label','Үйлчилгээ үзүүлсэн ажилтан');
      pick.append(new Option('Ажилтан сонгох',''));for(const staff of firms)pick.append(new Option(staff.name,String(staff.id)));
      const existing=[...new Set(confirmed.map(x=>Number(x.performed_by)).filter(Boolean))];
      if(existing.length===1 && firms.some(x=>Number(x.id)===existing[0])) pick.value=String(existing[0]);
      const providersBySlot=new Map(), overrides=document.createElement('details');
      if(confirmed.length>1){
        overrides.append(mk('summary','Үйлчилгээ бүр өөр ажилтантай'));
        for(const item of confirmed){
          const type=cache.services.find(x=>Number(x.id)===Number(item.service_id));
          const f=mk('label',(item.booked_time||'')+' '+(type?.name||item.service||'Үйлчилгээ')+' ');
          const choose=document.createElement('select');choose.className='ctl sm';
          choose.append(new Option('Дээрх ажилтнаар',''));
          for(const worker of firms)choose.append(new Option(worker.name,String(worker.id)));
          f.append(choose);overrides.append(f);providersBySlot.set(item.id,choose);
        }
      }
      const packageSelect=document.createElement('select');
      packageSelect.className='ctl';packageSelect.setAttribute('aria-label','Ашиглах багц');
      const packagesStatus=mk('p','','page-sub');packagesStatus.setAttribute('role','status');
      const loadPackages=async()=>{
        const employee=bookingEmployee();
        if(!employee&&!isAdminUser()){packagesStatus.textContent='Эхлээд бүртгэх ажилтнаа сонгоно уу.';return;}
        lookup.disabled=true;
        packageSelect.replaceChildren(new Option('Багц сонгох',''));
        packagesStatus.textContent='Ашиглаж болох багцыг шалгаж байна…';
        try{
          const {data,error}=await sb.rpc('cryo_visit_package_options',{p_ids:unresolved.map(x=>x.id),p_actor:employee?.id||null});
          if(error)throw error;
          const options=data?.options||[];
          for(const c of options){
            const balance=c.services.map(x=>x.label+' '+x.remaining+' эрх (ашиглах '+x.needed+')').join(', ');
            packageSelect.append(new Option(c.package_label+(c.guest_approved?' · Зөвшөөрөлтэй':'')+' · '+balance+(c.expires_on?' · '+c.expires_on:''),String(c.id)));
          }
          packageSelect.hidden=!options.length;
          packagesStatus.textContent=options.length?'Үлдэгдлийг хараад ашиглах багцаа сонгоно уу.':data?.reason==='identity'?'Нэр, утас болон багцын эзэмшигчийг тулгах шаардлагатай. Эрх хасаагүй.':'Сонгосон үйлчилгээнүүдэд хүрэлцэх баталгаатай багц алга. Эрх хасаагүй.';
        }catch(error){packagesStatus.textContent=error.message||'Багц шалгаж чадсангүй.';}
        finally{lookup.disabled=false;}
      };
      const lookup=btn('Ашиглах багц харах',loadPackages);
      packageSelect.hidden=true;
      if(unresolved.length)details.addEventListener('toggle',()=>{if(details.open&&packageSelect.options.length===0&&!lookup.disabled)loadPackages();});
      const finish=btn('Хадгалах',async()=>{
        const employee=bookingEmployee();
        if(!pick.value){note.textContent='Үйлчилгээ үзүүлсэн ажилтнаа сонгоно уу.';pick.focus();return;}
        if(!employee&&!isAdminUser()){note.textContent='Бүртгэх ажилтны нэрээ сонгоно уу.';return;}
        if(unresolved.length&&!packageSelect.value){packagesStatus.textContent='Эрх хасахын тулд баталгаатай багц сонгоно уу.';return;}
        if(stage==='waiting'&&!confirm('Ирэлт бүртгэгдээгүй байна. Үйлчилгээг өмнө нь хийсэн бол дууссанаар бүртгэнэ үү.'))return;
        finish.disabled=true;pick.disabled=true;packageSelect.disabled=true;
        try{
          const {data,error}=await sb.rpc('complete_cryo_visit',{p_ids:confirmed.map(x=>x.id),p_actor:employee?.id||null,p_provider:Number(pick.value),...(unresolved.length?{p_contract:Number(packageSelect.value)}:{}),...(overrides.open ? {p_providers:Object.fromEntries([...providersBySlot].filter(([,select])=>select.value).map(([id,select])=>[id,Number(select.value)]))} : {})});
          if(error)throw error;
          applyCheckoutResult(data);renderBookings();renderOverview();
          note.textContent=confirmed.length+' үйлчилгээ дууслаа.'+(packages.length?' Багцын '+packages.length+' эрх хасагдлаа.':'')+' Төлбөрийн бүртгэл өөрчлөгдөөгүй.';
          if(packages.length) {
            window.dispatchEvent(new CustomEvent('cryo:package-redemptions-changed'));
            void refreshPackageRedemptions(packages.map(x=>x.id));
          }
        }catch(error){note.textContent=error.message || 'Хадгалж чадсангүй.';finish.disabled=false;pick.disabled=false;packageSelect.disabled=false;}
      });
      finish.className='btn-sm primary';
      box.append(pick,finish);
      details.append(s,mk('p',confirmed.length>1?'Сонгосон ажилтан энэ захиалгын '+confirmed.length+' үйлчилгээнд бүртгэгдэнэ. Өөр ажилтнууд хийсэн бол доороос өөрчилнө.':(packages.length?'Баталгаатай багцаас эрх хасна. Мөнгөн орлого үүсэхгүй.':'Үйлчилгээ л дуусна. Төлбөр тусдаа.'),'page-sub'),box);
      if(confirmed.length>1)details.append(overrides);
      if(unresolved.length)details.append(lookup,packageSelect,packagesStatus);
      if(unresolved.length&&isAdminUser()){
        const guest=document.createElement('details');guest.append(mk('summary','Өөр хүн ашиглах зөвшөөрөл'));
        const form=document.createElement('form');form.className='today-tender';
        const input=(name,type,max)=>{
          const label=mk('label',name+' '), a=document.createElement('input');
          a.type=type;a.className='ctl';a.required=true;
          if(type==='number'){a.min='1';a.step='1';}else a.maxLength=max;
          label.append(a);form.append(label);return a;
        };
        const contract=input('Багцын дугаар','number'), proof=input('Эзэмшигчийн зөвшөөрлийн баримт','text',150);
        const allow=mk('button','Зөвшөөрөл бүртгэх','btn-sm primary');allow.type='submit';form.append(allow);
        const revoke=btn('Зөвшөөрлийг цуцлах',()=>toggleGuest(true));form.append(revoke);
        const toggleGuest=async cancel=>{
          const id=Number(contract.value);
          if(!Number.isSafeInteger(id)||id<=0){packagesStatus.textContent='Багцын дугаар оруулна уу.';return;}
          if(!cancel&&proof.value.trim().length<3){packagesStatus.textContent='Зөвшөөрлийн баримтаа оруулна уу.';return;}
          if(cancel&&!confirm('Энэ ирэлтийн зөвшөөрлийг цуцлах уу?'))return;
          allow.disabled=true;revoke.disabled=true;
          try{
            const {error}=await sb.rpc('cryo_guest_package_visit',{p_ids:unresolved.map(x=>x.id),p_contract:id,p_consent_ref:cancel?null:proof.value.trim(),p_revoke:cancel});
            if(error)throw error;
            await loadPackages();
            note.textContent=cancel?'Зөвшөөрлийг цуцлав. Эрх хасаагүй.':'Зөвхөн энэ ирэлтэд зөвшөөрөл бүртгэгдлээ. Эрх хасаагүй.';
          }catch(error){note.textContent=error.message||'Зөвшөөрөл хадгалагдсангүй.';}
          finally{allow.disabled=false;revoke.disabled=false;}
        };
        form.onsubmit=e=>{e.preventDefault();void toggleGuest(false);};
        guest.append(mk('p','Эзэмшигчийн зөвшөөрлийг тулгасан бол зөвхөн энэ ирэлтэд хэрэглэнэ.','page-sub'),form);
        details.append(guest);
      }

      h.append(details);
    }
    card.append(h,actions);list.append(card);
  }
  if(!list.children.length)list.append(mk('p',q?'Хайлт, шүүлтэд тохирох захиалга алга.':todayStage!=='all'?'Энэ төлөвт ирэлт алга.':'Өнөөдөр захиалга алга.','page-sub'));
}

// Every package-use completion must run through complete_cryo_visit; the
// legacy status/provider controls do not own the entitlement ledger.
function openPackageCompletion(booking) {
  if (booking.booked_date !== bookingDateToday() || booking.status === 'done') {
    alert('Өмнөх өдрийн эсвэл дууссан багцын захиалгыг автоматаар дахин хасахгүй. Админаар түүхийг тулгана уу.');
    return;
  }
  switchView('bookings');
  todayStage='all';
  const search=$('todaySearch');
  if(search)search.value=booking.ref||booking.customer_name||'';
  renderTodayDesk({listOnly:true});
  const card=$('todayList')?.querySelector('article');
  const complete=[...(card?.querySelectorAll('details')||[])].find(d=>['Үйлчилгээ дуусгах','Ирэлтгүйгээр дуусгах'].includes(d.querySelector('summary')?.textContent));
  if(complete)complete.open=true;
  $('todayFeedback').textContent='Багцын эрхийг эндээс үйлчилгээ дуусгахад автоматаар хасна. '+(booking.status==='pending'?'Эхлээд ирэлтийг бүртгэнэ үү.':'Ажилтан, шаардлагатай бол багцаа сонгоно уу.');
  card?.scrollIntoView({block:'nearest'});
}

async function refreshPackageRedemptions(bookingIds) {
  const result=await sb.from('package_redemptions').select('id,contract_id,session_id,used_on,units,service_id,service_label,staff_id,notes,completed_booking_id').in('completed_booking_id',bookingIds);
  if(result.error){console.warn('[package redemptions] refresh:',result.error.message);return;}
  const rows=result.data||[], ids=new Set(rows.map(x=>Number(x.id)));
  cache.redemptions=[...cache.redemptions.filter(x=>!ids.has(Number(x.id))),...rows];
  renderContracts();renderCoverage();
}

function renderBookings() {
  renderTodayDesk();
  daySheet?.render();
  const body = $("bkBody");
  body.innerHTML = "";
  syncBookingDeviceFilter();
  renderBookingSchedule();
  const rows = cache.bookings
    .filter((b) => bkFilter === "all" || b.status === bkFilter)
    .filter(b => !bkFrom || b.booked_date >= bkFrom)
    .filter(b => !bkTo || b.booked_date <= bkTo)
    .filter(b => isAdminUser() || staffBookingDays().includes(b.booked_date))
    .filter((b) => bkDevice === "all" || String(bookingCalendar(b)) === bkDevice)
    .sort((a, b) => String(a.starts_at || '').localeCompare(String(b.starts_at || '')));

  if (!rows.length) {
    body.innerHTML = '<tr><td colspan="9"><div class="empty">Захиалга алга байна.</div></td></tr>';
    return;
  }

  const visibleIds=new Set(rows.map(b=>b.id));
  const groups=bookingGroups(cache.bookings).filter(group=>group.some(b=>visibleIds.has(b.id)));
  const groupRows=new Map();
  for(const group of groups){
    const live=group.filter(b=>b.status!=='cancelled');
    const unpaid=live.filter(b=>b.booking_kind!=='package'&&b.payment_status!=='paid'&&!todayClaims.has(Number(b.id)));
    const anchor=unpaid[0]||group[0], summary=document.createElement('tr');
    summary.className='booking-group-row';
    const usage=bookingUsage(live,cache.services), dueUsage=bookingUsage(unpaid,cache.services);
    summary.appendChild(cell(`${group.length} цаг`, 't-strong'));
    const who=document.createElement('td'),whoName=document.createElement('div'),whoPhone=document.createElement('div');
    whoName.className='t-strong';whoName.textContent=[...new Set(group.map(b=>b.customer_name))].join(' / ');
    if(customerIsVip(anchor)){const vip=document.createElement('span');vip.className='vip-badge';vip.textContent='VIP';whoName.append(' ',vip);}
    whoPhone.style.cssText='font-size:11.5px;color:var(--text-muted);margin-top:3px';whoPhone.textContent=anchor.phone||'Утасгүй';who.append(whoName,whoPhone);summary.append(who);
    const detailCell=document.createElement('td');const details=document.createElement('div'),heading=document.createElement('button');heading.type='button';heading.className='btn-sm ghost';heading.setAttribute('aria-expanded','false');
    heading.textContent=`${usage.label||group.length+' үйлчилгээ'} · Дэлгэрэнгүй ▾`;detailCell.append(heading);
    const table=document.createElement('table');table.className='tbl';const nested=document.createElement('tbody');table.append(nested);details.className='tbl-wrap';details.append(table);summary.append(detailCell);
    const times=group.map(b=>b.booked_time).filter(Boolean);
    summary.appendChild(cell(`${fmtDate(anchor.booked_date)} · ${times.length?times[0]+(times.length>1?'–'+times[times.length-1]:''):'—'}`,'t-mono'));
    summary.appendChild(cell(money(unpaid.length?dueUsage.total:usage.total),'t-mono'));
    summary.appendChild(cell([...new Set(group.map(b=>STATUS_MN[b.status]||b.status))].join(' / ')));
    const payCell=document.createElement('td'),pay=document.createElement('select');pay.className='ctl sm';
    pay.setAttribute('aria-label',`Төлөлт ${anchor.customer_name}`);
    pay.innerHTML='<option value="pending">Хүлээгдэж байгаа</option><option value="paid">Төлбөр төлсөн</option><option value="gift">Gift card-аар</option><option value="internal">Дотоод ажилтан</option>';
    pay.disabled=!unpaid.length;
    const saleOf=b=>cache.sales.find(s=>Number(s.booking_id)===Number(b.id));
    const internal=live.length&&live.every(b=>saleOf(b)?.is_internal), gift=live.length&&live.every(b=>Number(saleOf(b)?.gift_card||0)>0);
    pay.value=unpaid.length?'pending':internal?'internal':gift?'gift':'paid';
    if(live.length&&live.every(b=>b.booking_kind==='package')){pay.add(new Option('Багцын эрхээр','package'));pay.value='package';}
    pay.onchange=()=>{if(pay.value==='internal')recordInternalBooking(anchor,pay,unpaid);else if(pay.value==='paid'||pay.value==='gift')openBookingPayment(anchor,unpaid,pay.value==='gift'?'gift':'cash');pay.value='pending';};
    payCell.append(pay);summary.append(payCell);
    summary.appendChild(cell(unpaid.length>1?`${unpaid.length} цагийг нэг дор төлнө`:'Дэлгэрэнгүйгээс сонгоно'));
    summary.appendChild(cell(unpaid.length&&unpaid.length<live.length?'Хэсэгчлэн төлөгдсөн · үлдсэн цагуудыг нэгтгэн төлнө':''));
    const expanded=document.createElement('tr'),expandedCell=document.createElement('td');expandedCell.colSpan=9;expanded.hidden=true;expandedCell.append(details);expanded.append(expandedCell);heading.onclick=()=>{expanded.hidden=!expanded.hidden;heading.setAttribute('aria-expanded',String(!expanded.hidden));heading.textContent=`${usage.label||group.length+' үйлчилгээ'} · ${expanded.hidden?'Дэлгэрэнгүй ▾':'Хураах ▴'}`;};body.append(summary,expanded);for(const booking of group)groupRows.set(booking.id,nested);
  }
  groups.flat().forEach((b) => {
    const tr = document.createElement("tr");
    tr.appendChild(cell(b.ref, "t-strong t-mono"));

    const who = document.createElement("td");
    who.innerHTML = "";
    const n = document.createElement("div");
    n.className = "t-strong";
    n.textContent = esc(b.customer_name);
    const p = document.createElement("div");
    p.style.cssText = "font-size:11.5px;color:var(--text-muted);margin-top:3px";
    p.textContent = esc(b.phone || "");
    who.append(n, p);
    tr.appendChild(who);

    const service = cache.services.find((s) => Number(s.id) === Number(b.service_id));
    tr.appendChild(cell(b.package || service?.name || b.service || "—"));
    const duration = b.duration_minutes ? ` · ${b.duration_minutes} мин` : "";
    tr.appendChild(cell(`${fmtDate(b.booked_date)} · ${b.booked_time || "—"}${duration}`, "t-mono"));
    tr.appendChild(cell(money(b.amount), "t-mono"));

    const st = document.createElement("td");
    const sel = document.createElement("select");
    sel.className = "ctl sm";
    sel.style.maxWidth = "160px";
    Object.entries(STATUS_MN).forEach(([k, label]) => {
      const o = document.createElement("option");
      o.value = k;
      o.textContent = label;
      if (b.status === k) o.selected = true;
      sel.appendChild(o);
    });
    sel.addEventListener("change", async () => {
      if(b.booking_kind==='package'&&sel.value==='done'){sel.value=b.status;openPackageCompletion(b);return;}
      const employee = bookingEmployee();
      if (!isAdminUser() && !employee) { sel.value=b.status; return alert('Бүртгэх ажилтны нэрээ сонгоно уу.'); }
      st.classList.add("saving");
      sel.disabled=true;
      const { data, error } = await sb.rpc('set_booking_status',{p_booking_id:b.id,p_status:sel.value,p_staff_id:employee?.id || null});
      st.classList.remove("saving");
      sel.disabled=false;
      if (error) {
        alert("Хадгалж чадсангүй: " + error.message);
        sel.value = b.status;
        return;
      }
      Object.assign(b,data.booking);
      if (data.sale) window.dispatchEvent(new CustomEvent('cryo:sale-saved',{detail:data.sale}));
      renderOverview();
      renderBookings();
    });
    st.appendChild(sel);
    tr.appendChild(st);
    const payment = document.createElement('td');
    payment.textContent=b.status==='cancelled'?'—':b.booking_kind==='package'?'Багцын эрхээр':b.payment_status==='paid'?(cache.sales.some(s=>Number(s.booking_id)===Number(b.id)&&s.is_internal)?'Дотоод ажилтан':'Төлсөн'):'Хүлээгдэж байгаа · дээрх мөрөөс нэгтгэн төлнө';tr.appendChild(payment);
    const providerCell = document.createElement('td');
    const provider = document.createElement('select');
    provider.className = 'ctl sm';
    provider.setAttribute('aria-label', `Үйлчилгээ үзүүлсэн ажилтан ${b.ref}`);
    provider.appendChild(new Option('Ажилтан сонгох', ''));
    cache.staff.filter(person => person.active || Number(person.id) === Number(b.performed_by)).forEach(person => {
      const option = new Option(person.name, String(person.id));
      option.disabled = !person.active; provider.appendChild(option);
    });
    provider.value = b.performed_by ? String(b.performed_by) : '';
    provider.disabled = b.status === 'cancelled';
    provider.addEventListener('change', async () => {
      if (!provider.value) { provider.value = b.performed_by ? String(b.performed_by) : ''; return; }
      if(b.booking_kind==='package'){provider.value=b.performed_by?String(b.performed_by):'';openPackageCompletion(b);return;}
      provider.disabled = true;
      try {
        const {data,error} = await sb.rpc('record_booking_provider', {p_booking_id:b.id,p_staff_id:Number(provider.value)});
        if (error) throw error;
        Object.assign(b,data); renderBookings(); renderOverview();
      } catch (error) {
        provider.value = b.performed_by ? String(b.performed_by) : '';
        alert('Хадгалж чадсангүй: ' + error.message);
      } finally { provider.disabled = b.status === 'cancelled'; }
    });
    providerCell.appendChild(provider);
    if (b.performed_at) { const hint=document.createElement('small'); hint.textContent='Үйлчилгээ үзүүлсэн'; providerCell.appendChild(hint); }
    tr.appendChild(providerCell);
    const noteCell = cell(b.note || b.notes || "—", "record-note");
    {
      const edit = document.createElement('button');
      edit.type = 'button'; edit.className = 'btn-sm ghost'; edit.textContent = 'Засах';
      edit.style.marginLeft = '8px';
      edit.onclick = () => openBookingEdit(b);
      const remove = document.createElement('button');
      remove.type = 'button'; remove.className = 'btn-sm ghost'; remove.textContent = 'Устгах';
      remove.style.marginLeft = '6px';
      remove.onclick = () => deleteBooking(b, remove);
      if (staffCanChange(b.booked_date)) noteCell.append(edit);
      if (staffCanDelete(b.booked_date)) noteCell.append(remove);
    }
    tr.appendChild(noteCell);

    groupRows.get(b.id).appendChild(tr);
  });
}

// Services nested under a parent (e.g. beauty treatments) share the parent's calendar.
const calendarOf = (service) => Number(service?.parent_id || service?.id || 0);
function bookingCalendar(booking) {
  return Number(booking.calendar_id) || calendarOf(cache.services.find(s => Number(s.id) === Number(booking.service_id))) || Number(booking.service_id);
}
function listedServices() {
  return cache.services.filter(s => s.category !== 'legacy-import' && !s.archived_at);
}

function syncBookingDeviceFilter() {
  const select = $("bkDevice");
  if (!select) return;
  const current = bkDevice;
  select.innerHTML = '<option value="all">Бүх төхөөрөмж</option>';
  listedServices().filter((service) => service.active && !service.parent_id).forEach((service) => select.appendChild(new Option(service.name, String(service.id))));
  bkDevice = [...select.options].some((option) => option.value === current) ? current : "all";
  select.value = bkDevice;
  if (!select.dataset.wired) {
    select.dataset.wired = "1";
    select.addEventListener("change", () => { bkDevice = select.value; renderBookings(); });
  }
}

// Thirty calendar booking days including today; yesterday is read-only.
const STAFF_BOOKING_DAYS = 30;
function staffBookingDays() {
  const formatter = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ulaanbaatar', year:'numeric', month:'2-digit', day:'2-digit' });
  const now = Date.now();
  return Array.from({ length: STAFF_BOOKING_DAYS + 1 }, (_, index) => formatter.format(new Date(now + (index - 1) * 86400000)));
}

const staffCanChange = day => isAdminUser() || staffBookingDays().slice(1).includes(day);
// Do not broaden the pre-existing irreversible deletion permission with the booking horizon.
const staffCanDelete = day => isAdminUser() || staffBookingDays().slice(1, 3).includes(day);

function bookingDateToday() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ulaanbaatar', year:'numeric', month:'2-digit', day:'2-digit' }).format(new Date());
}

function bookingEmployee() {
  return selectedSharedStaff() || cache.staff.find(item => item.active && (item.user_id===me?.id || (item.email && item.email.toLowerCase()===me?.email?.toLowerCase()))) || null;
}

function renderBookingSchedule() {
  const tabs = $("bkDeviceTabs"), date = $("bkScheduleDate"), grid = $("bkScheduleSlots");
  if (!tabs || !date || !grid) return;
  if (!date.value) date.value = bookingDateToday();
  if (!date.dataset.wired) {
    date.dataset.wired = '1';
    $("bkFromDate").value='';
    $("bkApplyDates").addEventListener('click', () => {
      const from = $("bkFromDate").value, to = $("bkToDate").value;
      if (from && to && to < from) return alert('Дуусах өдөр эхлэх өдрөөс өмнө байж болохгүй.');
      bkFrom = from; bkTo = to; renderBookings();
    });
    $("bkAllDates").addEventListener('click', () => {
      $("bkFromDate").value='';
      $("bkToDate").value='';
      bkFrom = ''; bkTo = '';
      bkFilter='all'; bkDevice='all';
      $("bkFilters").querySelectorAll('[data-status]').forEach(button => button.classList.toggle('on', button.dataset.status==='all'));
      renderBookings();
    });
    date.addEventListener('change', renderBookings);
    $("bkNewCancel").addEventListener('click', () => { bkSelectedSlots = []; renderBookingSelection(); renderBookings(); });
    $("bkNewRecipient").addEventListener('change', renderBookingSelection);
    $("bkNewSave").addEventListener('click', saveStaffBooking);
  }
  if (date.dataset.filterRole !== me?.role) {
    date.dataset.filterRole=me?.role || '';
    $("bkFromDate").value='';
    $("bkToDate").value='';
    bkFrom = ''; bkTo = '';
  }
  $("bkAllDates").hidden=!isAdminUser();
  const staffDays = isAdminUser() ? null : staffBookingDays();
  // Staff can read yesterday, and book/edit from today through the 30-day window.
  date.min = staffDays ? staffDays[1] : ''; date.max = staffDays ? staffDays.at(-1) : '';
  ['bkFromDate','bkToDate'].forEach(id => { $(id).min = staffDays ? staffDays[0] : ''; $(id).max = date.max; });
  if (staffDays && !staffDays.slice(1).includes(date.value)) date.value = staffDays[1];
  tabs.replaceChildren();
  const devices = listedServices().filter(service => service.active && !service.parent_id);
  [{id:'all', name:'Бүх захиалга'}, ...devices].forEach(service => {
    const button = document.createElement('button');
    button.className = 'chip-btn' + (String(service.id) === bkDevice ? ' on' : '');
    button.textContent = service.name;
    button.setAttribute('aria-pressed', String(String(service.id) === bkDevice));
    button.onclick = () => { bkDevice = String(service.id); renderBookings(); };
    tabs.appendChild(button);
  });
  grid.replaceChildren();
  const calendar = devices.find(item => String(item.id) === bkDevice);
  // A calendar with nested treatments: pick which one is being booked.
  let picker = $("bkSubService");
  if (!picker) {
    picker = document.createElement('select'); picker.id = 'bkSubService'; picker.className = 'ctl';
    picker.setAttribute('aria-label', 'Үйлчилгээний төрөл'); picker.style.cssText = 'max-width:520px;margin:10px 0';
    picker.addEventListener('change', () => { bkSubService[bkDevice] = picker.value; renderBookingSchedule(); });
    $("bkScheduleHint").before(picker);
  }
  const children = calendar ? listedServices().filter(item => item.active && Number(item.parent_id) === Number(calendar.id)) : [];
  picker.hidden = !children.length;
  let service = calendar;
  if (children.length) {
    picker.replaceChildren(...[calendar, ...children].map(item => new Option(`${item.name} · ${item.duration_minutes} мин · ${money(item.price)}`, String(item.id))));
    service = [calendar, ...children].find(item => String(item.id) === String(bkSubService[bkDevice])) || calendar;
    picker.value = String(service.id);
  }
  const step = service ? Math.max(30, CryoSchedule.blockedMinutes(service.duration_minutes)) : 30;
  $("bkScheduleHint").textContent = service ? `${service.name} · ${service.duration_minutes} минут · цаг ${step} минутын зайтай. Нэг буюу олон сул цаг сонгоно уу. Төхөөрөмж, өдөр солиход сонголт хадгалагдана.` : 'Төхөөрөмж дээр дарж цагуудыг харна уу.';
  if (typeof bookingsLoadState !== "undefined" && bookingsLoadState !== "ready") {
    $("bkScheduleHint").textContent = "Цагийн жагсаалтыг уншиж дуустал сул цаг харуулахгүй.";
    return;
  }
  if (!service || !date.value) return;
  const duration = Number(service.duration_minutes) || 30;
  const bookings = cache.bookings.filter(row => bookingCalendar(row) === Number(calendar.id) && row.status !== 'cancelled');
  const slotCalendar = slot => calendarOf(cache.services.find(item => Number(item.id) === Number(slot.serviceId)));
  const slotEnd = slot => Date.parse(slot.startsAt) + CryoSchedule.blockedMinutes(cache.services.find(item => Number(item.id) === Number(slot.serviceId))?.duration_minutes) * 60000;
  for (let minute = 9 * 60; minute + duration <= 21 * 60; minute += step) {
    const time = `${String(Math.floor(minute / 60)).padStart(2,'0')}:${String(minute % 60).padStart(2,'0')}`;
    const startsAt = `${date.value}T${time}:00+08:00`, start = Date.parse(startsAt);
    const end = start + CryoSchedule.blockedMinutes(duration) * 60000;
    const occupied = bookings.find(row => CryoSchedule.overlaps(start, end, Date.parse(row.starts_at), Date.parse(row.blocked_until || row.ends_at)));
    const past = start < Date.now();
    const button = document.createElement('button');
    const selected = bkSelectedSlots.some(slot => slot.serviceId === service.id && slot.startsAt === startsAt);
    button.className = 'booking-slot' + (selected ? ' selected' : '');
    button.setAttribute('aria-pressed', String(selected));
    button.disabled = !!occupied;
    const label = document.createElement('strong'), detail = document.createElement('small');
    label.textContent = time;
    const startsHere = occupied && Date.parse(occupied.starts_at) >= start && Date.parse(occupied.starts_at) < end;
    detail.textContent = occupied ? (startsHere ? `Захиалгатай · ${occupied.customer_name || ''}` : `Завгүй · ${occupied.booked_time || ''} · ${occupied.customer_name || ''}`) : past ? 'Өнгөрсөн сул цаг · Нөхөж бүртгэх' : 'Сул · Бүртгэх';
    button.append(label, detail);
    button.onclick = () => {
      if (selected) bkSelectedSlots = bkSelectedSlots.filter(slot => !(slot.serviceId === service.id && slot.startsAt === startsAt));
      else {
        if (bkSelectedSlots.some(slot => slotCalendar(slot) === Number(calendar.id) && CryoSchedule.overlaps(start, end, Date.parse(slot.startsAt), slotEnd(slot)))) {
          return alert('Сонгосон цагтай давхцаж байна. Өөр цаг сонгоно уу.');
        }
        bkSelectedSlots.push({ serviceId: service.id, startsAt, ref: 'STAFF-' + crypto.randomUUID() });
      }
      $("bkNewStatus").textContent = '';
      renderBookingSelection();
      renderBookingSchedule();
    };
    grid.appendChild(button);
  }
}

function renderBookingSelection() {
  $("bkNewForm").hidden = !bkSelectedSlots.length;
  $("bkNewTitle").textContent = `Сонгосон ${bkSelectedSlots.length} цагт захиалга бүртгэх`;
  const teamMode = $("bkNewRecipient").value === 'team';
  const contactless=$("bkNewRecipient").value==='walk_in';
  if($("bkNewPhoneField"))$("bkNewPhoneField").hidden=contactless;
  if($("bkNewKind")){if(contactless)$("bkNewKind").value='standard';$("bkNewKind").disabled=contactless;}

  $("bkNewName").closest('.field').hidden = teamMode;
  $("bkNewTeamField").hidden = !teamMode;
  const list = $("bkSelectedTimes"); list.replaceChildren();
  bkSelectedSlots.forEach(slot => {
    const button = document.createElement('button'); button.className = 'chip-btn';
    button.textContent = `${cache.services.find(s => s.id === slot.serviceId)?.name || ''} · ${slot.startsAt.slice(0,10)} ${slot.startsAt.slice(11,16)} ×`;
    button.title = 'Сонголтоос хасах';
    button.onclick = () => { bkSelectedSlots = bkSelectedSlots.filter(s => s !== slot); renderBookingSelection(); renderBookingSchedule(); };
    list.appendChild(button);
  });
  if (teamMode) loadBookingTeams();
}

async function loadBookingTeams() {
  const select = $("bkNewTeam"), previous = select.value;
  const {data,error} = await sb.from('sports_teams').select('id,name').is('archived_at',null).order('name');
  if (error) { $("bkNewStatus").textContent = 'Багуудыг татаж чадсангүй: ' + error.message; return; }
  bkTeams = data || [];
  select.replaceChildren(new Option('Багаа сонгоно уу', ''));
  bkTeams.forEach(team => select.add(new Option(team.name, String(team.id))));
  select.value = previous;
}

async function readStaffBookingCustomer(name, phone) {
  const { data, error } = await sb.from("customers").select("*").eq("phone", phone).maybeSingle();
  if (error) throw error;
  const nameForMatch = value => String(value || "").trim().replace(/\s+/g, " ").toLowerCase();
  return { data, matches: !!data?.id && nameForMatch(data.full_name) === nameForMatch(name) };
}

// The database trigger registers an eligible booking atomically; this verifies its readback only.
async function verifyStaffBookingCustomer(name, phone) {
  const status = $("bkSavedStatus"), retry = $("bkVerifyCustomer");
  if (!status || !retry) return;
  const attempt = async () => {
    retry.disabled = true;
    status.textContent = "Цаг хадгалагдсан. Үйлчлүүлэгчийн бүртгэлийг шалгаж байна…";
    try {
      const { data, matches } = await readStaffBookingCustomer(name, phone);
      if (matches) {
        cache.customers = [data, ...cache.customers.filter(row => Number(row.id) !== Number(data.id))];
        renderCustomers();
        status.textContent = "Цаг болон үйлчлүүлэгчийн бүртгэл хадгалагдлаа.";
        retry.hidden = true;
      } else {
        status.textContent = data?.id
          ? "Цаг хадгалагдсан. Энэ дугаар өөр нэрээр бүртгэлтэй байна. Үйлчлүүлэгчийн жагсаалтаас шалгана уу."
          : "Цаг хадгалагдсан. Үйлчлүүлэгчийн бүртгэл олдсонгүй. Дахин цаг захиалах хэрэггүй.";
        retry.hidden = false;
      }
    } catch {
      status.textContent = "Цаг хадгалагдсан. Үйлчлүүлэгчийн бүртгэлийг шалгаж чадсангүй. Дахин цаг захиалах хэрэггүй.";
      retry.hidden = false;
    } finally { retry.disabled = false; }
  };
  retry.onclick = attempt;
  await attempt();
}

async function saveStaffBooking() {
  const button = $("bkNewSave"), slots = [...bkSelectedSlots];
  if (button.disabled || !slots.length || (typeof bookingsLoadState !== "undefined" && bookingsLoadState !== "ready")) return;
  const teamMode = $("bkNewRecipient").value === 'team', contactless = $("bkNewRecipient").value === 'walk_in';
  const team = teamMode ? bkTeams.find(t => String(t.id) === $("bkNewTeam").value) : null;
  const name = teamMode ? team?.name : $("bkNewName").value.trim(), phone = contactless ? null : $("bkNewPhone").value.trim();
  if (!name || (!contactless&&!phone)) return alert('Үйлчлүүлэгч эсвэл багаа сонгож, холбоо барих утсаа оруулна уу.');
  const international = $("bkNewRecipient").value === 'international';
  const individual = !teamMode && !contactless && !international;
  const normalized = individual ? normalizePhone(phone) : '';
  const foreignDigits = international ? phone.replace(/[ ()-]/g, '') : '';
  if (international && (!/^\+[1-9]\d{8,14}$/.test(foreignDigits) || foreignDigits.startsWith('+976'))) return alert('Гадаад утсыг улсын кодтой (+…) оруулна уу. Монгол дугаарт «Нэг үйлчлүүлэгч»-ийг сонгоно уу.');
  if (individual && normalized.length !== 8) return alert('Үйлчлүүлэгчийн утсыг 8 оронтой оруулна уу. Утасгүй бол «Утасгүй шууд ирсэн хүн»-ийг сонгоно уу.');
  if (individual && name.length > 160) return alert('Үйлчлүүлэгчийн нэр 160 тэмдэгтээс уртгүй байна.');
  const employee = bookingEmployee()||(contactless&&isAdminUser()?cache.staff.find(x=>x.active&&Number(x.id)===Number($("todayIntakeActor")?.value)):null);
  if ((isSharedStaffAccount()||contactless) && !employee) return alert('Бүртгэх ажилтны нэрээ сонгоно уу.');
  if (contactless && slots.some(x=>x.startsAt.slice(0,10)!==bookingDateToday())) return alert('Утасгүй шууд ирэлтийг зөвхөн өнөөдөр бүртгэнэ.');
  // Selections survive device/day changes, so confirm every time before booking several slots.
  if (slots.length > 1) {
    const list = [...slots].sort((a,b)=>a.startsAt.localeCompare(b.startsAt)).map(slot => `• ${slot.startsAt.slice(0,10)} ${slot.startsAt.slice(11,16)} · ${cache.services.find(s => s.id === slot.serviceId)?.name || ''}`).join('\n');
    if (!confirm(`${name}-д дараах ${slots.length} цагийг бүртгэх үү?\n\n${list}\n\nБуруу цаг байвал «Cancel» дараад × дээр дарж хасна уу.`)) return;
  }
  if (slots.some(slot => !staffCanChange(slot.startsAt.slice(0,10)))) return alert('Ажилтан өнөөдрөөс эхлэн 30 хоногийн дотор цаг захиална. Бусад өдрийг сонголтоос хасна уу.');
  button.disabled = true;

  try {
    const group = crypto.randomUUID();
    // One insert statement: a conflict rolls back every selected slot.
    const { data, error } = await sb.from('bookings').insert(slots.map(slot => ({
      ref: slot.ref, booking_group: group, customer_name: teamMode ? `Баг: ${name}` : name, phone: international ? foreignDigits : individual ? normalized : phone,
      team_id: team?.id || null, service_id: slot.serviceId, starts_at: slot.startsAt,
      booking_kind: contactless ? "standard" : $("bkNewKind").value, status: 'confirmed', amount: 0, deposit: 0,
      staff_id: employee?.id || null, user_id: null,
      note: `Ажилтнаар бүртгэсэн: ${employee?.name || me?.full_name || me?.email || ''}. ${$("bkNewNote").value.trim()}`,
    }))).select();
    if (error) throw error;
    const ids = new Set(data.map(row => row.id));
    cache.bookings = [...data, ...cache.bookings.filter(row => !ids.has(row.id))];
    bkSelectedSlots = [];
    ['bkNewName','bkNewPhone','bkNewNote'].forEach(id => { $(id).value = ''; });
    const todays=data.find(x=>x.booked_date===bookingDateToday());
    if(todays && $("todaySearch")){ if(typeof todayStage!=="undefined")todayStage="all"; $("todaySearch").value=todays.ref||phone; }
    renderBookingSelection(); renderBookings(); renderOverview();
    if(todays && $("todaySearch")){ $("todaySearch").focus?.(); $("todayDesk")?.scrollIntoView?.({block:'start'}); }
    if (individual) await verifyStaffBookingCustomer(name, normalized);
    else {
      const status = $("bkSavedStatus"), retry = $("bkVerifyCustomer");
      if (status) status.textContent = teamMode ? "Багийн цаг хадгалагдлаа." : international ? "Цаг хадгалагдлаа. Гадаад дугаар цагаар хадгалагдсан; үйлчлүүлэгчийн үндсэн жагсаалтад нэмэгдээгүй." : "Утасгүй ирэлтийн цаг хадгалагдлаа.";
      if (retry) { retry.onclick = null; retry.hidden = true; }
    }
  } catch (error) {
    $("bkNewStatus").textContent = error.code === '23P01' ? 'Сонгосон цагийн аль нэг нь захиалагдсан эсвэл давхцсан байна. Аль ч цаг хадгалагдаагүй. Сонголтоо засна уу.' : 'Хадгалалт баталгаажаагүй. Дахин оролдохоос өмнө цагийн жагсаалтаас шалгана уу.';
    const refreshed = await fetchAll(() => sb.from('bookings').select('*').order('id'));
    if (!refreshed.error) { cache.bookings = refreshed.data || []; renderBookings(); }
  } finally { button.disabled = false; }
}

/* ══════════════════════════════════════════════════════════════
   MESSAGES
   ══════════════════════════════════════════════════════════════ */
function renderMessages() {
  const body = $("msgBody");
  body.innerHTML = "";
  if (!cache.messages.length) {
    body.innerHTML = '<tr><td colspan="6"><div class="empty">Хүсэлт алга байна.</div></td></tr>';
    return;
  }
  cache.messages.forEach((m) => {
    const tr = document.createElement("tr");
    if (m.handled) tr.style.opacity = ".5";
    tr.appendChild(cell(fmtDate(m.created_at), "t-mono"));
    tr.appendChild(cell(m.name, "t-strong"));

    const c = document.createElement("td");
    c.innerHTML = "";
    const a = document.createElement("div");
    a.textContent = esc(m.phone || "");
    const b2 = document.createElement("div");
    b2.style.cssText = "font-size:11.5px;color:var(--text-muted);margin-top:3px";
    b2.textContent = esc(m.email || "");
    c.append(a, b2);
    tr.appendChild(c);

    tr.appendChild(cell(m.service || "—"));

    const msg = document.createElement("td");
    msg.style.cssText = "max-width:320px;white-space:normal;line-height:1.55";
    msg.textContent = esc(m.message || "");
    tr.appendChild(msg);

    const act = document.createElement("td");
    if (isAdminUser()) {
      const btn = document.createElement("button");
      btn.className = "btn-sm " + (m.handled ? "ghost" : "primary");
      btn.textContent = m.handled ? "Буцаах" : "Хариулсан";
      btn.addEventListener("click", async () => {
        btn.disabled = true;
        const { error } = await sb
          .from("contact_messages")
          .update({ handled: !m.handled })
          .eq("id", m.id);
        btn.disabled = false;
        if (error) return alert("Хадгалж чадсангүй: " + error.message);
        m.handled = !m.handled;
        renderMessages();
        renderOverview();
      });
      act.appendChild(btn);
    } else {
      act.textContent = m.handled ? "Хариулсан" : "Хүлээгдэж буй";
      act.style.color = "var(--text-muted)";
    }
    tr.appendChild(act);

    body.appendChild(tr);
  });
}

/* ══════════════════════════════════════════════════════════════
   SERVICES
   ══════════════════════════════════════════════════════════════ */
function wireServiceForm() {
  const add = $("svcAdd");
  if (!add || add.dataset.wired) return;
  add.dataset.wired = '1';
  add.onclick = () => {
    const parent = $("svcNewParent");
    parent.replaceChildren(new Option('Бие даасан үйлчилгээ', ''));
    listedServices().filter(s => !s.parent_id).forEach(s => parent.add(new Option(`${s.name} дотор`, String(s.id))));
    $("svcNewStatus").textContent = '';
    $("svcForm").hidden = false; $("svcNewName").focus();
  };
  $("svcNewCancel").onclick = () => { $("svcForm").hidden = true; };
  $("svcNewSave").onclick = async () => {
    const button = $("svcNewSave");
    if (button.disabled) return;
    const name = $("svcNewName").value.trim().replace(/\s+/g, ' ');
    const minutes = Number($("svcNewMinutes").value), price = Number($("svcNewPrice").value);
    const parent = cache.services.find(s => String(s.id) === $("svcNewParent").value) || null;
    if (!name) return alert('Үйлчилгээний нэр оруулна уу.');
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 480) return alert('Хугацааг 1–480 минутын бүхэл тоогоор оруулна уу.');
    if (!Number.isInteger(price) || price < 0) return alert('Үнээ зөв оруулна уу.');
    const siblings = cache.services.filter(s => Number(s.parent_id || 0) === Number(parent?.id || 0));
    const row = {
      slug: 'svc-' + crypto.randomUUID().slice(0, 12), name, category: parent?.category || 'custom',
      duration: `${minutes} мин`, duration_minutes: minutes, price, active: true,
      sort: Math.max(0, ...siblings.map(s => Number(s.sort) || 0)) + 1,
    };
    if (parent) row.parent_id = parent.id;
    button.disabled = true;
    const { data, error } = await sb.from('services').insert(row).select().single();
    button.disabled = false;
    if (error) { $("svcNewStatus").textContent = error.code === '23505' ? 'Ийм нэртэй үйлчилгээ аль хэдийн байна.' : 'Хадгалж чадсангүй: ' + error.message; return; }
    cache.services.push(data);
    $("svcNewName").value = ''; $("svcForm").hidden = true;
    renderServices(); renderBookings();
  };
}

function renderServices() {
  const body = $("svcBody");
  body.innerHTML = "";
  wireServiceForm();
  if ($("svcAdd")) $("svcAdd").hidden = !isAdminUser();
  /* the names imported from the old sheets are history, not a price list —
     they are counted on the Excel шилжилт page instead */
  const all = listedServices();
  if (!all.length) {
    body.innerHTML =
      '<tr><td colspan="6"><div class="empty">Үйлчилгээ алга. setup.sql-ийг ажиллуулсан уу?</div></td></tr>';
    return;
  }
  const bySort = (a, b) => Number(a.sort) - Number(b.sort) || Number(a.id) - Number(b.id);
  const services = all.filter(s => !s.parent_id).sort(bySort)
    .flatMap(parent => [parent, ...all.filter(s => Number(s.parent_id) === Number(parent.id)).sort(bySort)]);
  services.forEach((s) => {
    const tr = document.createElement("tr");
    const nm = document.createElement("td");
    const nmIn = document.createElement("input");
    nmIn.className = "ctl sm";
    nmIn.style.cssText = `min-width:240px;${s.parent_id ? 'margin-left:22px;width:calc(100% - 22px)' : 'font-weight:700'}`;
    nmIn.maxLength = 160;
    nmIn.value = esc(s.name);
    nmIn.readOnly = !isAdminUser();
    nm.appendChild(nmIn);
    tr.appendChild(nm);
    const parent = cache.services.find(p => Number(p.id) === Number(s.parent_id));
    tr.appendChild(cell(parent ? `${parent.name} дотор` : (s.category || "—")));

    const dur = document.createElement("td");
    const durIn = document.createElement("input");
    durIn.className = "ctl sm num";
    durIn.type = "number"; durIn.min = "1"; durIn.max = "480"; durIn.step = "1";
    durIn.style.maxWidth = "110px";
    durIn.value = Number(s.duration_minutes || 30);
    dur.appendChild(durIn);
    tr.appendChild(dur);

    const pr = document.createElement("td");
    const prIn = document.createElement("input");
    prIn.className = "ctl sm num";
    prIn.type = "number";
    prIn.min = "0";
    prIn.step = "1000";
    prIn.value = Number(s.price || 0);
    pr.appendChild(prIn);
    tr.appendChild(pr);

    const ac = document.createElement("td");
    const acIn = document.createElement("input");
    acIn.type = "checkbox";
    acIn.checked = !!s.active;
    acIn.style.cssText = "width:18px;height:18px;accent-color:#58c6ff;cursor:pointer";
    ac.appendChild(acIn);
    tr.appendChild(ac);

    const actions = saveCell(async () => {
      const minutes = Number(durIn.value), name = nmIn.value.trim().replace(/\s+/g, ' ');
      if (!name) throw new Error('Нэр хоосон байна');
      if (!Number.isInteger(minutes) || minutes < 1 || minutes > 480) throw new Error('Хугацаа 1–480 минут байна');
      const patch = {
        name,
        price: Number(prIn.value) || 0,
        active: acIn.checked,
        updated_at: new Date().toISOString(),
      };
      // Keep the public text label unless the length actually changed.
      if (minutes !== Number(s.duration_minutes)) { patch.duration_minutes = minutes; patch.duration = `${minutes} мин`; }
      const { error } = await sb.from("services").update(patch).eq("id", s.id);
      if (error) throw error;
      Object.assign(s, patch);
      renderBookings();
    });
    if (isAdminUser()) {
      const remove = document.createElement("button");
      remove.className = "btn-sm ghost";
      remove.style.marginLeft = "7px";
      remove.textContent = "Устгах";
      remove.addEventListener("click", async () => {
        if (!confirm(`«${s.name}» үйлчилгээг устгах уу? Өмнөх захиалга, борлуулалтын түүх хадгалагдана.`)) return;
        remove.disabled = true;
        const { error } = await sb.rpc('remove_service', { p_id: s.id });
        if (error) { remove.disabled = false; return alert("Устгаж чадсангүй: " + error.message); }
        cache.services = cache.services.filter(row => Number(row.id) !== Number(s.id));
        renderServices(); renderBookings();
      });
      actions.appendChild(remove);
    }
    tr.appendChild(actions);
    body.appendChild(tr);
  });
}

/* ══════════════════════════════════════════════════════════════
   PACKAGES
   ══════════════════════════════════════════════════════════════ */
function renderPackages() {
  const body = $("pkgBody");
  body.innerHTML = "";
  if (!cache.packages.length) {
    body.innerHTML =
      '<tr><td colspan="7"><div class="empty">Багц алга. setup.sql-ийг ажиллуулсан уу?</div></td></tr>';
    return;
  }
  cache.packages.forEach((p) => {
    const tr = document.createElement("tr");

    const nm = document.createElement("td");
    const t1 = document.createElement("div");
    t1.className = "t-strong";
    t1.textContent = esc(p.name);
    const t2 = document.createElement("div");
    t2.style.cssText = "font-size:11.5px;color:var(--text-muted);margin-top:3px";
    t2.textContent = esc(p.kicker || "");
    nm.append(t1, t2);
    if (p.is_vip) { const vip = document.createElement("span"); vip.className = "vip-badge"; vip.textContent = "VIP"; t1.append(" ", vip); }
    let vipIn = null;
    if (isAdminUser() && "is_vip" in p) {
      const vipLabel = document.createElement("label");
      vipLabel.style.cssText = "display:flex;gap:6px;align-items:center;font-size:11.5px;margin-top:5px;cursor:pointer";
      vipIn = document.createElement("input"); vipIn.type = "checkbox"; vipIn.checked = !!p.is_vip;
      vipLabel.append(vipIn, "VIP хэрэглэгчийн багц");
      nm.appendChild(vipLabel);
    }
    tr.appendChild(nm);

    tr.appendChild(cell(p.period || "—"));

    if (!isAdminUser()) {
      tr.appendChild(cell(money(p.old_price || 0), "t-mono"));
      tr.appendChild(cell(money(p.price || 0), "t-mono t-strong"));
      tr.appendChild(cell(p.featured ? "Тийм" : "Үгүй"));
      tr.appendChild(cell(p.active ? "Идэвхтэй" : "Идэвхгүй"));
      tr.appendChild(cell(""));
      body.appendChild(tr);
      return;
    }

    const oldTd = document.createElement("td");
    const oldIn = document.createElement("input");
    oldIn.className = "ctl sm num";
    oldIn.type = "number";
    oldIn.min = "0";
    oldIn.step = "1000";
    oldIn.value = Number(p.old_price || 0);
    oldTd.appendChild(oldIn);
    tr.appendChild(oldTd);

    const newTd = document.createElement("td");
    const newIn = document.createElement("input");
    newIn.className = "ctl sm num";
    newIn.type = "number";
    newIn.min = "0";
    newIn.step = "1000";
    newIn.value = Number(p.price || 0);
    newTd.appendChild(newIn);
    tr.appendChild(newTd);

    const ft = document.createElement("td");
    const ftIn = document.createElement("input");
    ftIn.type = "checkbox";
    ftIn.checked = !!p.featured;
    ftIn.style.cssText = "width:18px;height:18px;accent-color:#58c6ff;cursor:pointer";
    ft.appendChild(ftIn);
    tr.appendChild(ft);

    const ac = document.createElement("td");
    const acIn = document.createElement("input");
    acIn.type = "checkbox";
    acIn.checked = !!p.active;
    acIn.style.cssText = "width:18px;height:18px;accent-color:#58c6ff;cursor:pointer";
    ac.appendChild(acIn);
    tr.appendChild(ac);

    const actions = saveCell(async () => {
      const patch = {
        old_price: Number(oldIn.value) || 0,
        price: Number(newIn.value) || 0,
        featured: ftIn.checked,
        active: acIn.checked,
        updated_at: new Date().toISOString(),
      };
      if (vipIn) patch.is_vip = vipIn.checked;
      const { error } = await sb.from("packages").update(patch).eq("id", p.id);
      if (error) throw error;
      Object.assign(p, patch);
    });
    const remove = document.createElement("button");
    remove.className = "btn-sm ghost";
    remove.style.marginLeft = "7px";
    remove.textContent = "Устгах";
    remove.addEventListener("click", async () => {
      if (!confirm(`“${p.name}” багцыг сайтаас устгах уу? Түүхэн тайлан хадгалагдана.`)) return;
      remove.disabled = true;
      const { error } = await sb.from("packages")
        .update({ active: false, archived_at: new Date().toISOString(), updated_at: new Date().toISOString() })
        .eq("id", p.id);
      if (error) {
        remove.disabled = false;
        return alert("Багц устгаж чадсангүй: " + error.message);
      }
      cache.packages = cache.packages.filter((row) => row.id !== p.id);
      renderPackages();
    });
    actions.appendChild(remove);
    tr.appendChild(actions);
    body.appendChild(tr);
  });
}

/* ── customer packages: who bought what, how much is left ─────── */
const CPK_STATUS = {
  active: ["Идэвхтэй", "#58c6ff"],
  completed: ["Дууссан", "var(--text-muted)"],
  expired: ["Хугацаа дууссан", "#ffb454"],
  cancelled: ["Цуцалсан", "#ff7a7a"],
  needs_review: ["Шалгах", "#ffb454"],
};

function contractRows() {
  /* one pass over the redemptions so a customer with hundreds of visits
     still costs the same as one with a single visit */
  const used = new Map();
  const last = new Map();
  cache.redemptions.forEach((r) => {
    const id = Number(r.contract_id);
    used.set(id, (used.get(id) || 0) + (Number(r.units) || 1));
    const on = String(r.used_on || "");
    if (on && on > (last.get(id) || "")) last.set(id, on);
  });
  return cache.contracts.map((c) => {
    const id = Number(c.id);
    const spent = used.get(id) || 0;
    const total = c.total_units == null ? null : Number(c.total_units);
    return {
      ...c,
      __used: spent,
      __total: total,
      __left: total == null ? null : Math.max(0, total - spent),
      __last: last.get(id) || "",
      __label: c.package_label || "—",
      __customer: c.customer_label || "—",
    };
  });
}

function renderContracts() {
  const body = $("cpkBody");
  if (!body) return;

  const all = contractRows();
  syncContractFilters(all);

  const needle = cpkSearch.trim().toLowerCase();
  const rows = all
    .filter((r) => cpkStatus === "all" || r.status === cpkStatus)
    .filter((r) => cpkPkg === "all" || r.__label === cpkPkg)
    .filter(
      (r) =>
        !needle ||
        matchesName(r.__customer, needle) ||
        r.__label.toLowerCase().includes(needle),
    )
    .sort(
      (a, b) =>
        String(b.__last).localeCompare(String(a.__last)) ||
        String(b.purchased_on || "").localeCompare(String(a.purchased_on || "")),
    );

  const customers = new Set(all.map((r) => r.__customer)).size;
  const activeRows = all.filter((r) => r.status === "active");
  const remaining = activeRows.reduce((a, r) => a + (r.__left || 0), 0);
  const usedTotal = all.reduce((a, r) => a + r.__used, 0);

  $("cpkKpis").innerHTML = [
    ["Үйлчлүүлэгч", customers.toLocaleString("en-US"), all.length + " багц"],
    ["Идэвхтэй багц", activeRows.length.toLocaleString("en-US"), "дуусаагүй"],
    ["Үлдсэн эрх", remaining.toLocaleString("en-US"), "идэвхтэй багцад"],
    ["Ашигласан удаа", usedTotal.toLocaleString("en-US"), "нийт ирц"],
  ]
    .map(
      ([l, v, n]) =>
        '<div class="kpi"><div class="kpi-label">' + l + '</div><div class="kpi-val">' + v +
        '</div><div class="kpi-note">' + n + "</div></div>",
    )
    .join("");

  $("cpkSub").textContent = rows.length
    ? `${rows.length} багц харагдаж байна`
    : "Үйлчлүүлэгчийн багц";

  body.innerHTML = "";
  if (!rows.length) {
    body.innerHTML =
      '<tr><td colspan="9"><div class="empty">Үйлчлүүлэгчийн багц алга. Excel-ээс импортлосон уу?</div></td></tr>';
    return;
  }

  rows.forEach((r) => {
    const tr = document.createElement("tr");
    tr.className = "clickable-row";
    tr.tabIndex = 0;
    tr.setAttribute("aria-label", `${r.__customer} — ${r.__label} багцын дэлгэрэнгүй`);
    tr.addEventListener("click", (event) => {
      if (!event.target.closest("button,select,input,a")) openContractDetail(r);
    });
    tr.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") { event.preventDefault(); openContractDetail(r); }
    });
    tr.appendChild(cell(r.__customer, "t-strong"));

    const pkg = document.createElement("td");
    const name = document.createElement("div");
    name.textContent = esc(r.__label);
    pkg.appendChild(name);
    if (r.notes) {
      const note = document.createElement("div");
      note.style.cssText = "font-size:11.5px;color:var(--text-muted);margin-top:3px";
      note.textContent = esc(r.notes);
      pkg.appendChild(note);
    }
    tr.appendChild(pkg);

    tr.appendChild(cell(r.purchased_on || "—", "t-mono"));
    tr.appendChild(cell(r.__used, "t-mono"));
    tr.appendChild(cell(r.__total == null ? "—" : r.__total, "t-mono"));
    tr.appendChild(cell(r.__left == null ? "—" : r.__left, "t-mono"));
    tr.appendChild(cell(r.__last || "—", "t-mono"));

    const [label, colour] = CPK_STATUS[r.status] || [r.status, "var(--text-muted)"];
    const st = document.createElement("td");
    const pill = document.createElement("span");
    pill.textContent = label;
    pill.style.cssText =
      "display:inline-block;padding:3px 10px;border-radius:999px;font-size:11.5px;" +
      `color:${colour};border:1px solid currentColor;opacity:.9`;
    st.appendChild(pill);
    tr.appendChild(st);

    const actions = document.createElement("td");
    if (isAdminUser()) {
      const edit = document.createElement("button");
      edit.className = "btn-sm ghost";
      edit.textContent = "Засах";
      edit.addEventListener("click", () => openContractForm(r));
      const remove = document.createElement("button");
      remove.className = "btn-sm danger";
      remove.textContent = "Устгах";
      remove.addEventListener("click", () => deleteContract(r));
      actions.className = "row-actions";
      actions.append(edit, remove);
    }
    tr.appendChild(actions);

    body.appendChild(tr);
  });
}

function syncContractFilters(rows) {
  const select = $("cpkPkg");
  if (!select) return;
  const labels = [...new Set(rows.map((r) => r.__label))].sort((a, b) => a.localeCompare(b));
  select.innerHTML = '<option value="all">Бүх багц</option>';
  labels.forEach((l) => select.appendChild(new Option(l, l)));
  cpkPkg = labels.includes(cpkPkg) ? cpkPkg : "all";
  select.value = cpkPkg;
}

function wireContracts() {
  const search = $("cpkSearch");
  if (search) {
    search.addEventListener("input", () => {
      cpkSearch = search.value;
      renderContracts();
    });
  }
  const status = $("cpkStatus");
  if (status) {
    status.addEventListener("change", () => {
      cpkStatus = status.value;
      renderContracts();
    });
  }
  const pkg = $("cpkPkg");
  if (pkg) {
    pkg.addEventListener("change", () => {
      cpkPkg = pkg.value;
      renderContracts();
    });
  }
  $("cpkAdd")?.addEventListener("click", () => openContractForm());
  $("cpkClose")?.addEventListener("click", closeContractForm);
  $("cpkCancel")?.addEventListener("click", closeContractForm);
  $("cpkSave")?.addEventListener("click", saveContract);
  $("cpkDetailClose")?.addEventListener("click", closeContractDetail);
  $("cpkDetailOverlay")?.addEventListener("click", (event) => { if (event.target === $("cpkDetailOverlay")) closeContractDetail(); });
}

function closeContractDetail() {
  show($("cpkDetailOverlay"), false);
}

function openContractDetail(row) {
  const history = cache.redemptions
    .filter((item) => Number(item.contract_id) === Number(row.id))
    .sort((a, b) => String(b.used_on || "").localeCompare(String(a.used_on || "")) || Number(b.id || 0) - Number(a.id || 0));
  $("cpkDetailNotes").textContent = row.notes ? `Тэмдэглэл: ${row.notes}` : "";
  $("cpkDetailTitle").textContent = `${row.__customer} — ${row.__label}`;
  $("cpkDetailSub").textContent = `${row.purchased_on || "Огноо тодорхойгүй"} эхэлсэн · ${row.expires_on || "хугацаагүй"}`;
  $("cpkDetailKpis").innerHTML = [
    ["Нийт эрх", row.__total == null ? "—" : row.__total, "Багцын хэмжээ"],
    ["Ашигласан", row.__used, `${history.length} бүртгэл`],
    ["Үлдэгдэл", row.__left == null ? "—" : row.__left, "Одоогийн үлдэгдэл"],
    ["Сүүлд орсон", row.__last ? fmtDate(row.__last) : "—", "Сүүлийн үйлчилгээ"],
  ].map(([label, value, note]) => `<div class="kpi"><div class="kpi-label">${label}</div><div class="kpi-value">${value}</div><div class="kpi-note">${note}</div></div>`).join("");

  const body = $("cpkDetailBody");
  body.innerHTML = "";
  if (!history.length) {
    body.innerHTML = '<tr><td colspan="5"><div class="empty">Энэ багцын ашиглалтын түүх алга.</div></td></tr>';
  } else {
    history.forEach((item, index) => {
      const service = cache.services.find((entry) => Number(entry.id) === Number(item.service_id));
      const staff = cache.staff.find((entry) => Number(entry.id) === Number(item.staff_id));
      const tr = document.createElement("tr");
      tr.appendChild(cell(history.length - index, "t-mono"));
      tr.appendChild(cell(fmtDate(item.used_on), "t-mono t-strong"));
      tr.appendChild(cell(item.service_label || service?.name || row.__label || "—", "t-strong"));
      tr.appendChild(cell(item.units || 1, "t-mono"));
      tr.appendChild(cell([staff?.name, item.notes].filter(Boolean).join(" · ") || "—"));
      body.appendChild(tr);
    });
  }
  show($("cpkDetailOverlay"));
  $("cpkDetailClose").focus();
}

/* ── customer packages: add and edit by hand ──────────────────── */
let contractEditing = null;

function openContractForm(row = null) {
  contractEditing = row;
  $("cpkFormTitle").textContent = row ? "Багц засах" : "Багц нэмэх";
  $("cpk_customer").value = row?.customer_label || "";
  const customer=cache.customers.find(c=>Number(c.id)===Number(row?.customer_id));
  $("cpk_customer").dataset.customerId=customer?String(customer.id):'';
  $("cpk_phone").value=customer?.phone||'';
  $("cpk_package").value = row?.package_label || "";
  $("cpk_start").value = row?.purchased_on || "";
  $("cpk_expires").value = row?.expires_on || "";
  $("cpk_total").value = row?.total_units ?? "";
  $("cpk_state").value = row?.status || "active";
  $("cpk_notes").value = row?.notes || "";
  show($("cpkForm"));
  $("cpk_customer").focus();
  $("cpkForm").scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function closeContractForm() {
  contractEditing = null;
  show($("cpkForm"), false);
}

async function saveContract() {
  if (!isAdminUser()) return alert("Зөвхөн админ багц засах эрхтэй.");
  const patch = {
    customer_label: $("cpk_customer").value.trim(),
    customer_id: Number($("cpk_customer").dataset.customerId)||null,
    package_label: $("cpk_package").value.trim(),
    purchased_on: $("cpk_start").value || null,
    expires_on: $("cpk_expires").value || null,
    total_units: $("cpk_total").value === "" ? null : Number($("cpk_total").value),
    status: $("cpk_state").value,
    notes: $("cpk_notes").value.trim() || null,
  };
  if (!patch.customer_label || !patch.package_label)
    return alert("Үйлчлүүлэгч болон багцын нэрийг оруулна уу.");
  if (!contractEditing && !patch.customer_id) {
    try {
      const customer = await ensureCustomer(patch.customer_label, $("cpk_phone").value);
      patch.customer_id = customer.id;
      patch.customer_label = customer.full_name;
    } catch (error) { return alert(error.message); }
  }
  if (patch.expires_on && patch.purchased_on && patch.expires_on < patch.purchased_on)
    return alert("Дуусах огноо эхэлсэн огнооноос өмнө байж болохгүй.");

  const button = $("cpkSave");
  button.disabled = true;
  const { data, error } = contractEditing
    ? await sb.from("customer_package_contracts").update(patch).eq("id", contractEditing.id).select().maybeSingle()
    : await sb.from("customer_package_contracts").insert(patch).select().maybeSingle();
  button.disabled = false;
  if (error) return alert("Багц хадгалж чадсангүй: " + error.message);

  if (contractEditing) {
    const current = cache.contracts.find((c) => Number(c.id) === Number(contractEditing.id));
    if (current) Object.assign(current, data || patch);
  } else if (data) {
    cache.contracts.unshift(data);
  }
  closeContractForm();
  renderContracts();
  renderCoverage();
}

async function deleteContract(row) {
  if (!isAdminUser()) return alert("Зөвхөн админ багц устгах эрхтэй.");
  const used = cache.redemptions.filter((r) => Number(r.contract_id) === Number(row.id)).length;
  const warning = used
    ? `\n\nЭнэ багцад ${used} ирсэн бүртгэл холбоотой бөгөөд тэдгээр нь хамт устана.`
    : "";
  if (!confirm(`${row.customer_label} — ${row.package_label} багцыг устгах уу?${warning}`)) return;

  /* the redemptions point at the contract and block its delete, so they go first */
  if (used) {
    const { error } = await sb.from("package_redemptions").delete().eq("contract_id", row.id);
    if (error) return alert("Ирсэн бүртгэлийг устгаж чадсангүй: " + error.message);
    cache.redemptions = cache.redemptions.filter((r) => Number(r.contract_id) !== Number(row.id));
  }
  const { error } = await sb.from("customer_package_contracts").delete().eq("id", row.id);
  if (error) return alert("Багц устгаж чадсангүй: " + error.message);
  cache.contracts = cache.contracts.filter((c) => Number(c.id) !== Number(row.id));
  renderContracts();
  renderCoverage();
}

/* ── payroll ──────────────────────────────────────────────────── */
let payrollEditing = null;
let payYear = "all";
let payStaff = "all";
let paySearch = "";

function renderPayroll() {
  const body = $("payBody");
  if (!body) return;
  syncPayrollFilters();

  const needle = paySearch.trim().toLowerCase();
  const rows = cache.payroll
    .filter((r) => payYear === "all" || String(r.work_date || r.period_start || "").startsWith(payYear))
    .filter((r) => payStaff === "all" || r.staff_name === payStaff)
    .filter(
      (r) =>
        !needle ||
        String(r.customer_label || "").toLowerCase().includes(needle) ||
        String(r.period_label || "").toLowerCase().includes(needle),
    )
    .sort((a, b) =>
      String(b.work_date || b.period_start || "").localeCompare(String(a.work_date || a.period_start || "")),
    );

  const sum = rows.reduce((a, r) => a + Number(r.amount || 0), 0);
  const periods = new Set(rows.map((r) => r.period_label).filter(Boolean)).size;
  const people = new Set(rows.map((r) => r.staff_name)).size;

  $("payKpis").innerHTML = [
    ["Нийт дүн", "<small>₮</small>" + sum.toLocaleString("en-US"), rows.length + " мөр"],
    ["Цалингийн үе", periods.toLocaleString("en-US"), "бүртгэгдсэн"],
    ["Ажилтан", people.toLocaleString("en-US"), "орлоготой"],
    [
      "Дундаж мөр",
      "<small>₮</small>" + (rows.length ? Math.round(sum / rows.length).toLocaleString("en-US") : "0"),
      "нэг үйлчилгээнд",
    ],
  ]
    .map(
      ([l, v, n]) =>
        '<div class="kpi"><div class="kpi-label">' + l + '</div><div class="kpi-val">' + v +
        '</div><div class="kpi-note">' + n + "</div></div>",
    )
    .join("");

  $("paySub").textContent = `${rows.length} мөр · ₮${sum.toLocaleString("en-US")}`;

  body.innerHTML = "";
  if (!rows.length) {
    body.innerHTML =
      '<tr><td colspan="8"><div class="empty">Цалингийн бүртгэл алга байна.</div></td></tr>';
    return;
  }

  rows.forEach((row) => {
    const tr = document.createElement("tr");
    tr.appendChild(cell(row.work_date || "—", "t-mono"));
    tr.appendChild(cell(row.staff_name, "t-strong"));
    tr.appendChild(cell(row.customer_label || "—"));
    tr.appendChild(cell("₮" + Number(row.amount || 0).toLocaleString("en-US"), "t-mono"));
    tr.appendChild(cell(row.period_label || "—"));
    tr.appendChild(cell(row.note || "—"));
    tr.appendChild(cell(row.source === "workbook" ? "Excel" : "Гараар"));

    const actions = document.createElement("td");
    if (isAdminUser()) {
      const edit = document.createElement("button");
      edit.className = "btn-sm ghost";
      edit.textContent = "Засах";
      edit.addEventListener("click", () => openPayrollForm(row));
      const remove = document.createElement("button");
      remove.className = "btn-sm danger";
      remove.textContent = "Устгах";
      remove.addEventListener("click", () => deletePayroll(row));
      actions.className = "row-actions";
      actions.append(edit, remove);
    }
    tr.appendChild(actions);
    body.appendChild(tr);
  });
}

function syncPayrollFilters() {
  const yearSelect = $("payYear");
  if (!yearSelect) return;
  const years = [
    ...new Set(
      cache.payroll
        .map((r) => String(r.work_date || r.period_start || "").slice(0, 4))
        .filter((y) => /^\d{4}$/.test(y)),
    ),
  ].sort((a, b) => Number(b) - Number(a));
  yearSelect.innerHTML = '<option value="all">Бүх хугацаа</option>';
  years.forEach((y) => yearSelect.appendChild(new Option(y + " он", y)));
  payYear = years.includes(payYear) ? payYear : "all";
  yearSelect.value = payYear;

  const staffSelect = $("payStaff");
  const names = [...new Set(cache.payroll.map((r) => r.staff_name).filter(Boolean))].sort();
  staffSelect.innerHTML = '<option value="all">Бүх ажилтан</option>';
  names.forEach((n) => staffSelect.appendChild(new Option(n, n)));
  payStaff = names.includes(payStaff) ? payStaff : "all";
  staffSelect.value = payStaff;

  const formStaff = $("pay_staff");
  const chosen = formStaff.value;
  formStaff.innerHTML = '<option value="">Ажилтан сонгох</option>';
  cache.staff.forEach((s) => formStaff.appendChild(new Option(s.name, s.name)));
  names.forEach((n) => {
    if (!cache.staff.some((s) => s.name === n)) formStaff.appendChild(new Option(n, n));
  });
  formStaff.value = chosen;
}

function openPayrollForm(row = null) {
  payrollEditing = row;
  $("payFormTitle").textContent = row ? "Цалингийн мөр засах" : "Цалингийн мөр нэмэх";
  syncPayrollFilters();
  $("pay_staff").value = row?.staff_name || "";
  $("pay_date").value = row?.work_date || "";
  $("pay_customer").value = row?.customer_label || "";
  $("pay_amount").value = row?.amount ?? "";
  $("pay_start").value = row?.period_start || "";
  $("pay_end").value = row?.period_end || "";
  $("pay_label").value = row?.period_label || "";
  $("pay_note").value = row?.note || "";
  show($("payForm"));
  $("pay_staff").focus();
  $("payForm").scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function closePayrollForm() {
  payrollEditing = null;
  show($("payForm"), false);
}

async function savePayroll() {
  if (!isAdminUser()) return alert("Зөвхөн админ цалин засах эрхтэй.");
  const staffName = $("pay_staff").value.trim();
  const amount = Number($("pay_amount").value);
  if (!staffName) return alert("Ажилтныг сонгоно уу.");
  if (!(amount >= 0)) return alert("Дүнг зөв оруулна уу.");

  const patch = {
    staff_id: cache.staff.find((s) => s.name === staffName)?.id ?? null,
    staff_name: staffName,
    work_date: $("pay_date").value || null,
    customer_label: $("pay_customer").value.trim() || null,
    amount,
    period_start: $("pay_start").value || null,
    period_end: $("pay_end").value || null,
    period_label: $("pay_label").value.trim() || null,
    note: $("pay_note").value.trim() || null,
  };
  if (patch.period_end && patch.period_start && patch.period_end < patch.period_start)
    return alert("Үеийн дуусах огноо эхлэхээсээ өмнө байж болохгүй.");

  const button = $("paySave");
  button.disabled = true;
  const { data, error } = payrollEditing
    ? await sb.from("payroll").update(patch).eq("id", payrollEditing.id).select().maybeSingle()
    : await sb.from("payroll").insert(patch).select().maybeSingle();
  button.disabled = false;
  if (error) return alert("Цалин хадгалж чадсангүй: " + error.message);

  if (payrollEditing) {
    const current = cache.payroll.find((r) => Number(r.id) === Number(payrollEditing.id));
    if (current) Object.assign(current, data || patch);
  } else if (data) {
    cache.payroll.unshift(data);
  }
  closePayrollForm();
  renderPayroll();
  renderCoverage();
}

async function deletePayroll(row) {
  if (!isAdminUser()) return alert("Зөвхөн админ цалин устгах эрхтэй.");
  if (!confirm(`${row.staff_name} · ₮${Number(row.amount || 0).toLocaleString("en-US")} мөрийг устгах уу?`))
    return;
  const { error } = await sb.from("payroll").delete().eq("id", row.id);
  if (error) return alert("Устгаж чадсангүй: " + error.message);
  cache.payroll = cache.payroll.filter((r) => Number(r.id) !== Number(row.id));
  renderPayroll();
  renderCoverage();
}

function wirePayroll() {
  if (!$("payBody")) return;
  $("payAdd").addEventListener("click", () => openPayrollForm());
  $("payClose").addEventListener("click", closePayrollForm);
  $("payCancel").addEventListener("click", closePayrollForm);
  $("paySave").addEventListener("click", savePayroll);
  $("payYear").addEventListener("change", () => { payYear = $("payYear").value; renderPayroll(); });
  $("payStaff").addEventListener("change", () => { payStaff = $("payStaff").value; renderPayroll(); });
  $("paySearch").addEventListener("input", () => { paySearch = $("paySearch").value; renderPayroll(); });
}

function saveCell(run) {
  const td = document.createElement("td");
  const btn = document.createElement("button");
  btn.className = "btn-sm primary";
  btn.textContent = "Хадгалах";
  btn.addEventListener("click", async () => {
    btn.disabled = true;
    const old = btn.textContent;
    try {
      await run();
      btn.textContent = "✓ Хадгаллаа";
      setTimeout(() => {
        btn.textContent = old;
        btn.disabled = false;
      }, 1400);
    } catch (e) {
      btn.disabled = false;
      alert("Хадгалж чадсангүй: " + (e.message || e));
    }
  });
  td.appendChild(btn);
  return td;
}

/* ══════════════════════════════════════════════════════════════
   USERS — owner only
   ══════════════════════════════════════════════════════════════ */
function renderUsers() {
  const body = $("usrBody");
  if (!body) return;
  body.innerHTML = "";
  if (me.role !== "owner") return;

  if (!cache.users.length) {
    body.innerHTML = '<tr><td colspan="4"><div class="empty">Хэрэглэгч алга байна.</div></td></tr>';
    return;
  }

  cache.users.forEach((u) => {
    const tr = document.createElement("tr");
    tr.appendChild(cell(u.email, "t-strong"));
    tr.appendChild(cell(u.full_name || "—"));
    tr.appendChild(cell(fmtDate(u.created_at), "t-mono"));

    const rl = document.createElement("td");
    if (u.id === me.id) {
      const span = document.createElement("span");
      span.className = "pill st-confirmed";
      span.textContent = ROLE_MN[u.role] + " (та)";
      rl.appendChild(span);
    } else {
      const sel = document.createElement("select");
      sel.className = "ctl sm";
      sel.style.maxWidth = "180px";
      ["customer", "staff", "admin", "owner"].forEach((r) => {
        const o = document.createElement("option");
        o.value = r;
        o.textContent = ROLE_MN[r];
        if (u.role === r) o.selected = true;
        sel.appendChild(o);
      });
      sel.addEventListener("change", async () => {
        const next = sel.value;
        if (next === "owner" && !confirm(`${u.email} хаягт БҮРЭН эрх өгөх үү?`)) {
          sel.value = u.role;
          return;
        }
        rl.classList.add("saving");
        const { error } = await sb.from("profiles").update({ role: next }).eq("id", u.id);
        rl.classList.remove("saving");
        if (error) {
          alert("Эрх солиж чадсангүй: " + error.message);
          sel.value = u.role;
          return;
        }
        u.role = next;
      });
      rl.appendChild(sel);
    }
    tr.appendChild(rl);
    body.appendChild(tr);
  });
}


/* ══════════════════════════════════════════════════════════════
   REPORTS
   ══════════════════════════════════════════════════════════════ */

let repRange = "month";
let repSelectedYear = String(new Date().getFullYear());

function rangeBounds(kind) {
  const now = new Date();
  const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
  if (kind === "today") { const today=new Date(bookingDateToday()+'T00:00:00'); return [today,today]; }
  if (kind === "month") {
    return [new Date(now.getFullYear(), now.getMonth(), 1), startOfDay(now)];
  }
  if (kind === "prev") {
    return [
      new Date(now.getFullYear(), now.getMonth() - 1, 1),
      new Date(now.getFullYear(), now.getMonth(), 0),
    ];
  }
  if (kind === "q") {
    return [new Date(now.getFullYear(), now.getMonth() - 2, 1), startOfDay(now)];
  }
  if (kind === "year") {
    return [new Date(now.getFullYear(), 0, 1), startOfDay(now)];
  }
  if (kind === "selectedYear") {
    const year = Number(repSelectedYear);
    return [new Date(year, 0, 1), year === now.getFullYear() ? startOfDay(now) : new Date(year, 11, 31)];
  }
  if (kind === "custom") {
    const f = $("repFrom").value, t = $("repTo").value;
    return [f ? new Date(f) : new Date(2000, 0, 1), t ? new Date(t) : new Date()];
  }
  const firstSale = cache.sales.map((row) => row.sale_date).filter(Boolean).sort()[0];
  return [firstSale ? new Date(firstSale + "T00:00:00") : new Date(now.getFullYear(), 0, 1), startOfDay(now)]; // all
}

function wireReports() {
  $("repSales")?.addEventListener("click", () => {
    switchView("ledger");
    openLedForm(null);
  });
  const filters = $("repFilters");
  if (!filters) return;

  $("repYear")?.addEventListener("change", (event) => {
    repSelectedYear = event.target.value;
    filters.querySelectorAll(".chip-btn").forEach((x) => x.classList.remove("on"));
    repRange = repSelectedYear === "all" ? "all" : "selectedYear";
    renderReports();
  });

  filters.addEventListener("click", (e) => {
    const b = e.target.closest(".chip-btn");
    if (!b) return;
    filters.querySelectorAll(".chip-btn").forEach((x) => x.classList.remove("on"));
    b.classList.add("on");
    repRange = b.dataset.range;
    if (repRange === "all") repSelectedYear = "all";
    else if (repRange === "year") repSelectedYear = String(new Date().getFullYear());
    renderReports();
  });

  ["repFrom", "repTo"].forEach((id) => {
    const el = $(id);
    if (!el) return;
    el.addEventListener("change", () => {
      filters.querySelectorAll(".chip-btn").forEach((x) => x.classList.remove("on"));
      repRange = "custom";
      renderReports();
    });
  });

  const csv = $("repCsv");
  if (csv) csv.addEventListener("click", exportCsv);
  const pr = $("repPrint");
  if (pr) pr.addEventListener("click", () => window.print());
}

function isReportableSale(row) {
  return row.source !== 'booking' || Number(row.golomt||0)+Number(row.khan||0)+Number(row.cash||0)+Number(row.barter||0)+Number(row.gift_card||0)+Number(row.internal_amount||0)>0
    // A confirmed-but-unpaid booking carries a placeholder invoice; count an invoice only once the booking is paid.
    || (Number(row.invoice||0)>0 && cache.bookings.some(b=>Number(b.id)===Number(row.booking_id)&&b.payment_status==='paid'));
}

function reportRows() {
  const [from, to] = rangeBounds(me?.role === "staff" ? "today" : repRange);
  const end = new Date(to.getFullYear(), to.getMonth(), to.getDate(), 23, 59, 59, 999);
  const activeStaff = selectedSharedStaff();
  return {
    from,
    to: end,
    rows: cache.sales.filter((b) => {
      const d = new Date(b.sale_date + "T00:00:00");
      return isReportableSale(b) && d >= from && d <= end && (!activeStaff || saleBelongsToStaff(b, activeStaff));
    }),
  };
}

let extraIncomeRequest = crypto.randomUUID();
function wireExtraIncome() {
  const button = $("xiSave");
  if (!button || button.dataset.wired) return;
  button.dataset.wired = '1';
  const toggle = open => { $("extraIncomePanel").hidden = !open; $("xiOpen").setAttribute('aria-expanded', String(open)); if (open) { $("xiStatus").textContent = ''; $("xiSource").focus(); } };
  $("xiOpen").addEventListener('click', () => toggle($("extraIncomePanel").hidden));
  $("xiCancel").addEventListener('click', () => toggle(false));
  button.addEventListener('click', async () => {
    if (button.disabled) return;
    const employee = bookingEmployee(), amount = Number($("xiAmount").value), source = $("xiSource").value.trim();
    if (!isAdminUser() && !employee) return alert('Бүртгэх ажилтны нэрээ сонгоно уу.');
    if (!source) return alert('Хаанаас гэдгийг бөглөнө үү.');
    if (!Number.isSafeInteger(amount) || amount <= 0) return alert('Үнийн дүнгээ оруулна уу.');
    if (!$("xiMethod").value) return alert('Төлбөрийн хэлбэрээ сонгоно уу.');
    button.disabled = true;
    try {
      const { data, error } = await sb.rpc('add_extra_income', { p: { request_id: extraIncomeRequest, staff_id: employee?.id || null, kind: $("xiKind").value, source, amount, payment_method: $("xiMethod").value, note: $("xiNote").value.trim() } });
      if (error) throw error;
      extraIncomeRequest = crypto.randomUUID();
      window.dispatchEvent(new CustomEvent('cryo:sale-saved', { detail: data.sale }));
      $("xiStatus").textContent = `${data.sale.services} · ${source} · ${money(amount)} өнөөдрийн борлуулалтад бүртгэгдлээ.`;
      ['xiSource','xiAmount','xiMethod','xiNote'].forEach(id => { $(id).value = ''; });
    } catch (error) { alert('Орлого бүртгэж чадсангүй: ' + error.message); }
    finally { button.disabled = false; }
  });
}

function renderTodaySales() {
  wireExtraIncome();
  const body=$("repTodayBody");
  if (!body) return;
  const today=bookingDateToday(), employee=selectedSharedStaff();
  const rows=cache.sales.filter(row=>isReportableSale(row) && row.sale_date===today && (!employee || saleBelongsToStaff(row,employee))).sort((a,b)=>Number(b.id)-Number(a.id));
  $("repTodayTitle").textContent=`${today} · Өнөөдрийн борлуулалт · ${rows.length} бүртгэл`;
  body.replaceChildren();
  for (const row of rows) {
    const tr=document.createElement('tr');
    [today,row.customer_name || '—',row.services || '—',row.therapist || '—',money(rowTotal(row)),PAYS.filter(([key])=>Number(row[key])).map(([key,label])=>`${label}: ${money(row[key])}`).join(' · ') || '—'].forEach(value=>tr.appendChild(cell(value)));
    tr.appendChild(cell(row.note || "—", "record-note"));
    const action=document.createElement('td'), button=document.createElement('button');
    button.className='btn-sm ghost'; button.textContent='Засах';
    button.onclick=()=>{switchView('ledger');openLedForm(row);};
    if (isAdminUser()) action.appendChild(button);tr.appendChild(action);body.appendChild(tr);
  }
  if (!rows.length) body.innerHTML='<tr><td colspan="8"><div class="empty">Өнөөдөр борлуулалт бүртгэгдээгүй байна.</div></td></tr>';
}

const cryoCombinedMoneyHeader=['Огноо','Бичлэгийн №','Эх үүсвэр','Ажилтны №','Бэлэн','Хаан','Голомт','Буцаалт','Нээсэн авлага','Нэхэмжлэх','Бартер','Дотоод','Цэвэр мөнгө'];
function cryoCombinedMoneyRows(legacy,events){
  const amount=v=>Number(v||0);
  const a=legacy.map(x=>{
    const cash=amount(x.cash),khan=amount(x.khan),golomt=amount(x.golomt),refund=amount(x.refund);
    return [x.sale_date,'S-'+x.id,'Өмнөх борлуулалт',x.staff_id,cash,khan,golomt,refund,0,amount(x.invoice),amount(x.barter),amount(x.internal_amount),cash+khan+golomt-refund];
  });
  const b=events.filter(x=>['open','collect','refund'].includes(x.action)).map(x=>{
    const moneyIn=x.action==='collect';
    const cash=moneyIn?amount(x.cash):0,khan=moneyIn?amount(x.khan):0,golomt=moneyIn?amount(x.golomt):0;
    const refund=x.action==='refund'?amount(x.amount):0, claim=x.action==='open'?amount(x.amount):0;
    return [x.event_date,'R-'+x.event_id,({open:'Авлага нээсэн',collect:'Орлого орсон',refund:'Төлөлт буцаасан'})[x.action],x.staff_id,cash,khan,golomt,refund,claim,0,0,0,cash+khan+golomt-refund];
  });
  return [...a,...b].sort((x,y)=>String(x[0]).localeCompare(String(y[0]))||String(x[1]).localeCompare(String(y[1])));
}
function cryoCsv(rows){
  const quote=v=>{
    let x=String(v??'');
    if(typeof v!=='number'&&/^[\s]*[=+@-]/.test(x))x="'"+x;
    return '"'+x.replace(/"/g,'""')+'"';
  };
  return '\uFEFF'+rows.map(r=>r.map(quote).join(',')).join('\r\n');
}
async function cryoLegacyRowsMatch(rows,control){
  if(!control||Number(control.row_count)!==rows.length||!crypto.subtle)return false;
  const text=rows.map(x=>[x.id,x.sale_date,x.staff_id??'',...['cash','khan','golomt','refund','invoice','barter','internal_amount'].map(k=>Number(x[k]||0))].join('|')).sort().join('\n');
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));
  const fingerprint=Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('');
  return fingerprint===control.fingerprint;
}
let todayReportCache=null;
let todayReportSeq=0;
async function loadTodayMoneyReport(){
  const host=$("repTodayMoneyRange"), output=$("repTodayMoneyOutput"), copy=$("repTodayMoneyCsv"), combinedCsv=$("repCombinedMoneyCsv");
  if(!host||!output||!copy)return;
  host.hidden=!todayFinanceEnabled();if(host.hidden)return;
  const {from,to,rows}=reportRows(), actor=bookingEmployee(), actorId=isAdminUser()?null:actor?.id;
  copy.disabled=true;
  if(combinedCsv){combinedCsv.hidden=!isAdminUser();combinedCsv.disabled=true;}
  if(!isAdminUser()&&!actorId){output.textContent='Шинэ мөнгөн бүртгэл харахын тулд ажилтнаа сонгоно уу.';return;}
  const iso=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
  const f=iso(from), t=iso(to);
  if((Date.parse(t)-Date.parse(f))/86400000>365 || t<f){output.textContent='Шинэ мөнгөн бүртгэлд 366 хүртэл хоногийн хугацаа сонгоно уу.';return;}
  const token=++todayReportSeq,key=JSON.stringify([f,t,me?.id,actorId]);
  output.textContent='Шинэ мөнгөн бүртгэлийг тулгаж байна…';
  let value=!isAdminUser()&&todayReportCache?.key===key?todayReportCache.value:null;
  if(!value){
    const {data,error}=await sb.rpc('cryo_receivable_report',{p_from:f,p_to:t,p_staff_id:actorId||null});
    if(token!==todayReportSeq)return;
    if(error||!Array.isArray(data?.daily)){output.textContent='Шинэ мөнгөн бүртгэл уншигдсангүй. Дүнг нэгтгээгүй.';return;}
    todayReportCache={key,value:data};value=data;
  }
  if(token!==todayReportSeq)return;
  const daily=value.daily;
  const old=rows.reduce((n,x)=>n+Number(x.cash||0)+Number(x.khan||0)+Number(x.golomt||0)-Number(x.refund||0),0);
  const current=daily.reduce((n,x)=>n+Number(x.net_collected||0),0);
  // Independent database totals prevent a failed or stale legacy page from silently understating cash.
  let combined='';
  let reconciled=false;
  if(isAdminUser()){
    const {data:control,error:controlError}=await sb.rpc('cryo_legacy_money_control',{p_from:f,p_to:t});
    if(token!==todayReportSeq)return;
    reconciled=!controlError && await cryoLegacyRowsMatch(rows,control);
    if(token!==todayReportSeq)return;
    combined=reconciled?' · Нийт мөнгөн дүн '+money(old+current):' · Хуучин борлуулалт тулгагдаагүй. Нэгдсэн дүнг харуулаагүй.';
  }
  if(combinedCsv&&isAdminUser()&&reconciled){
    combinedCsv.disabled=false;
    combinedCsv.onclick=()=>{
      const journal=cryoCombinedMoneyRows(rows,value.events||[]);
      const b=new Blob([cryoCsv([cryoCombinedMoneyHeader,...journal])],{type:'text/csv;charset=utf-8;'});
      const l=document.createElement('a');l.href=URL.createObjectURL(b);l.download='cryo-negdsen-mongo-'+f+'-'+t+'.csv';
      document.body.append(l);l.click();setTimeout(()=>{URL.revokeObjectURL(l.href);l.remove();},500);
    };
  }
  output.textContent='Шинэ бүртгэлийн цэвэр орсон мөнгө '+money(current)+' · Хугацааны эцсийн авлага '+money(daily.at(-1)?.open_amount||0)+combined;
  copy.disabled=false;
  copy.onclick=()=>{
    const quote=v=>'"'+String(v??'').replace(/"/g,'""')+'"';
    const head=['Огноо','Бүртгэлийн №','Үйлдэл','Ажилтны №','Авлагын №','Төлөлтийн №','Бэлэн','Хаан','Голомт','Дүн'];
    const body=(value.events||[]).map(x=>[x.event_date,x.event_id,({open:'Авлага',collect:'Орлого',refund:'Буцаалт'})[x.action]||'Бусад',x.staff_id,x.receivable_id,x.collection_id,x.cash,x.khan,x.golomt,x.amount]);
    const blob=new Blob(['\uFEFF'+[head,...body].map(r=>r.map(quote).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8;'});
    const link=document.createElement('a');link.href=URL.createObjectURL(blob);
    link.download='cryo-mungun-burtgel-'+f+'-'+t+'.csv';document.body.append(link);link.click();
    setTimeout(()=>{URL.revokeObjectURL(link.href);link.remove();},500);
  };
}

function renderReports() {
  if (!$("repRange")) return;
  renderTodaySales();
  if(document.querySelector('[data-panel="reports"].on'))void loadTodayMoneyReport();
  fillYearSelect($("repYear"));
  if (![...$("repYear").options].some((option) => option.value === repSelectedYear)) {
    repSelectedYear = availableYears()[0] || "all";
  }
  $("repYear").value = repRange === "all" ? "all" : repSelectedYear;
  const isStaffReport = me?.role === "staff";
  const activeStaff = selectedSharedStaff();
  const { from, to, rows } = reportRows();

  $("repRange").textContent = fmtDate(from) + " — " + fmtDate(to);

  const revenue = rows.reduce((sum, row) => sum + rowTotal(row), 0);
  const expenseRows = cache.expenses.filter((row) => {
    const d = new Date(row.spend_date + "T00:00:00"); return d >= from && d <= to;
  });
  const expenses = expenseRows.reduce((sum, row) => sum + Number(row.amount || 0), 0);
  const profit = revenue - expenses;

  $("rRevenue").innerHTML = '<small>₮</small>' + revenue.toLocaleString("en-US");
  const compareFrom = new Date(from); compareFrom.setFullYear(compareFrom.getFullYear() - 1);
  const compareTo = new Date(to); compareTo.setFullYear(compareTo.getFullYear() - 1);
  const compareRows = isStaffReport || repRange === "all" ? [] : cache.sales.filter((row) => {
    const date = new Date(row.sale_date + "T00:00:00");
    return date >= compareFrom && date <= compareTo;
  });
  const compareRevenue = compareRows.reduce((sum, row) => sum + rowTotal(row), 0);
  const comparePct = compareRevenue ? ((revenue - compareRevenue) / compareRevenue) * 100 : null;
  $("rRevenueNote").textContent = isStaffReport
    ? `${activeStaff ? activeStaff.name + " · " : ""}${rows.length} өнөөдрийн бүртгэл`
    : repRange === "all"
    ? rows.length + " борлуулалтын бүртгэл"
    : `${rows.length} бүртгэл · өмнөх оны мөн үеэс ${comparePct === null ? "өгөгдөлгүй" : `${comparePct >= 0 ? "+" : ""}${comparePct.toFixed(1)}%`}`;
  $("rCount").textContent = rows.length.toLocaleString("en-US");
  $("rCountNote").textContent =
    "Ажилтны оруулсан бодит гүйлгээ";
  $("rAvg").innerHTML =
    '<small>₮</small>' +
    (rows.length ? Math.round(revenue / rows.length) : 0).toLocaleString("en-US");
  const staffAmount = rows.reduce((sum, row) => sum + Number(row.therapist_amount || 0), 0);
  $("rRateLabel").textContent = isStaffReport ? "Ажилтны дүн" : "Цэвэр ашиг";
  $("rRate").innerHTML =
    '<small>₮</small>' + (isStaffReport ? staffAmount : profit).toLocaleString("en-US");
  $("rRateNote").textContent = isStaffReport
    ? `${activeStaff?.name || "Таны"} борлуулалтын бүртгэлээс`
    : "Зардал " + money(expenses);

  /* daily (or monthly for long ranges) trend */
  const spanDays = Math.round((to - from) / 86400000);
  const byMonth = spanDays > 92;
  const buckets = [];
  if (byMonth) {
    const cur = new Date(from.getFullYear(), from.getMonth(), 1);
    while (cur <= to) {
      const key = cur.getFullYear() + "-" + String(cur.getMonth() + 1).padStart(2, "0");
      const v = rows.filter((b) => String(b.sale_date).slice(0, 7) === key).reduce((s, b) => s + rowTotal(b), 0);
      buckets.push({ label: cur.getMonth() + 1 + "-р", value: v });
      cur.setMonth(cur.getMonth() + 1);
    }
  } else {
    const cur = new Date(from.getFullYear(), from.getMonth(), from.getDate());
    while (cur <= to) {
      const key =
        cur.getFullYear() +
        "-" + String(cur.getMonth() + 1).padStart(2, "0") +
        "-" + String(cur.getDate()).padStart(2, "0");
      const v = rows.filter((b) => String(b.sale_date).slice(0, 10) === key).reduce((s, b) => s + rowTotal(b), 0);
      buckets.push({ label: String(cur.getDate()), value: v });
      cur.setDate(cur.getDate() + 1);
    }
  }
  drawBars($("repChart"), buckets);
  $("repTrendNote").textContent =
    (byMonth ? "Сараар" : "Өдрөөр") + " · нийт " + money(revenue);

  /* service / package breakdown */
  const agg = {};
  rows.forEach((b) => {
    const key = b.services || "Тодорхойгүй";
    agg[key] = agg[key] || { n: 0, sum: 0 };
    agg[key].n++;
    agg[key].sum += rowTotal(b);
  });
  const svcBody = $("repSvcBody");
  svcBody.innerHTML = "";
  const entries = Object.entries(agg).sort((a, b) => b[1].sum - a[1].sum);
  if (!entries.length) {
    svcBody.innerHTML =
      '<tr><td colspan="4"><div class="empty">Энэ хугацаанд борлуулалт алга.</div></td></tr>';
  } else {
    entries.forEach(([name, v]) => {
      const tr = document.createElement("tr");
      tr.appendChild(cell(name, "t-strong"));
      tr.appendChild(cell(v.n, "t-mono"));
      tr.appendChild(cell(money(v.sum), "t-mono"));
      tr.appendChild(shareCell(revenue ? (v.sum / revenue) * 100 : 0));
      svcBody.appendChild(tr);
    });
  }

  /* employee sales and attendance */
  const repStaffBody = $("repStaffBody");
  repStaffBody.innerHTML = "";
  const periodAttendance = allAttendanceRows().filter((row) => {
    const date = new Date(row.work_date + "T00:00:00");
    return date >= from && date <= to;
  });
  const assignedSaleIds = new Set();
  const staffEntries = cache.staff.map((staff) => {
    const names = [staff.name, ...(staff.aliases || [])].map((name) => String(name || "").trim().toLowerCase()).filter(Boolean);
    const staffSales = rows.filter((sale) => {
      const matches = Number(sale.staff_id) === Number(staff.id) || (!sale.staff_id && names.includes(String(sale.therapist || "").trim().toLowerCase()));
      if (matches) assignedSaleIds.add(sale.id);
      return matches;
    });
    const days = periodAttendance.filter((row) => Number(row.staff_id) === Number(staff.id) || (!row.staff_id && names.includes(String(row.staff_name || "").trim().toLowerCase()))).length;
    return { name: staff.name, count: staffSales.length, revenue: staffSales.reduce((sum, sale) => sum + rowTotal(sale), 0), days };
  }).filter((row) => row.count || row.days);
  const unassigned = rows.filter((sale) => !assignedSaleIds.has(sale.id));
  if (unassigned.length) {
    staffEntries.push({ name: "Ажилтан тодорхойгүй", count: unassigned.length, revenue: unassigned.reduce((sum, sale) => sum + rowTotal(sale), 0), days: 0 });
  }
  staffEntries.sort((a, b) => b.revenue - a.revenue);
  if (!staffEntries.length) {
    repStaffBody.innerHTML = '<tr><td colspan="5"><div class="empty">Энэ хугацаанд ажилтны үзүүлэлт алга.</div></td></tr>';
  } else {
    staffEntries.forEach((staff) => {
      const tr = document.createElement("tr");
      tr.appendChild(cell(staff.name, "t-strong"));
      tr.appendChild(cell(staff.count, "t-mono"));
      tr.appendChild(cell(money(staff.revenue), "t-mono"));
      tr.appendChild(shareCell(revenue ? (staff.revenue / revenue) * 100 : 0));
      tr.appendChild(cell(`${staff.days} өдөр`, "t-mono"));
      repStaffBody.appendChild(tr);
    });
  }

  /* status breakdown */
  const stBody = $("repStatusBody");
  stBody.innerHTML = "";
  PAYS.forEach(([k, label]) => {
    const list = rows.filter((b) => Number(b[k] || 0) > 0);
    const sum = list.reduce((s, b) => s + Number(b[k] || 0), 0);
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    const pill = document.createElement("span");
    pill.className = "pay-chip " + k;
    pill.textContent = label;
    td.appendChild(pill);
    tr.appendChild(td);
    tr.appendChild(cell(list.length, "t-mono"));
    tr.appendChild(cell(money(sum), "t-mono"));
    tr.appendChild(shareCell(rows.length ? (list.length / rows.length) * 100 : 0));
    stBody.appendChild(tr);
  });
}

function shareCell(pct) {
  const td = document.createElement("td");
  const wrap = document.createElement("div");
  wrap.style.cssText = "display:flex;align-items:center;gap:10px;min-width:150px";
  const bar = document.createElement("div");
  bar.style.cssText =
    "flex:1;height:6px;border-radius:99px;background:rgba(150,205,255,.12);overflow:hidden";
  const fill = document.createElement("div");
  fill.style.cssText =
    "height:100%;border-radius:99px;background:linear-gradient(90deg,#b3e2ff,#1a7fc4);width:" +
    Math.max(0, Math.min(100, pct)).toFixed(1) + "%";
  bar.appendChild(fill);
  const lab = document.createElement("span");
  lab.className = "t-mono";
  lab.style.cssText = "font-size:12px;min-width:44px;text-align:right";
  lab.textContent = pct.toFixed(1) + "%";
  wrap.append(bar, lab);
  td.appendChild(wrap);
  return td;
}

function exportCsv() {
  const { from, to, rows } = reportRows();
  const head = [
    "Огноо", "Үйлчлүүлэгч", "Үйлчилгээ", "Ажилтан", "Голомт", "Хаан",
    "Бэлэн", "Нэхэмжлэх", "Barter", "Буцаалт", "Нийт", "Тэмдэглэл",
  ];
  const q = (v) => '"' + String(v ?? "").replace(/"/g, '""') + '"';
  const lines = [head.map(q).join(",")];
  rows.forEach((b) => {
    lines.push(
      [
        b.sale_date, b.customer_name, b.services, b.therapist, b.golomt, b.khan,
        b.cash, b.invoice, b.barter, b.refund, rowTotal(b), b.note,
      ].map(q).join(","),
    );
  });

  // BOM so Excel opens the Cyrillic correctly
  const blob = new Blob(["\uFEFF" + lines.join("\r\n")], {
    type: "text/csv;charset=utf-8;",
  });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download =
    "cryo-tailan-" + fmtDate(from).replace(/\./g, "") + "-" + fmtDate(to).replace(/\./g, "") + ".csv";
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(a.href);
    a.remove();
  }, 500);
}




/* ══════════════════════════════════════════════════════════════
   SALES LEDGER — the daily book that used to live in the workbook
   ══════════════════════════════════════════════════════════════ */


let ledMonth = "all";
let ledStaff = "all";
let ledSearch = "";
let ledReviewOnly = false;
let ledEditing = null;
let ledLimit = 100;

const rowTotal = (r) =>
  Number(r.golomt || 0) + Number(r.khan || 0) + Number(r.cash || 0) +
  Number(r.invoice || 0) + Number(r.barter || 0) - Number(r.refund || 0);

function ledRows() {
  const activeStaff = selectedSharedStaff();
  return cache.sales.filter((r) => {
    if (activeStaff && !saleBelongsToStaff(r, activeStaff)) return false;
    if (ledMonth !== "all" && String(r.sale_date).slice(0, 7) !== ledMonth) return false;
    if (ledStaff !== "all" && (r.therapist || "—") !== ledStaff) return false;
    if (ledReviewOnly && !r.needs_review) return false;
    if (ledSearch) {
      const hay = ((r.customer_name || "") + " " + (r.services || "") + " " + (r.note || "")).toLowerCase();
      if (!matchesName(hay, ledSearch)) return false;
    }
    return true;
  });
}

function wireLedger() {
  if (!$("ledBody")) return;
  $("ledReport")?.addEventListener("click", () => switchView("reports"));
  $("ledMonth").addEventListener("change", () => {
    ledMonth = $("ledMonth").value;
    ledLimit = 100;
    renderLedger();
  });
  $("ledStaff").addEventListener("change", () => {
    ledStaff = $("ledStaff").value;
    ledLimit = 100;
    renderLedger();
  });
  $("ledSearch").addEventListener("input", () => {
    ledSearch = $("ledSearch").value.trim().toLowerCase();
    ledLimit = 100;
    renderLedger();
  });
  $("ledReview").addEventListener("change", () => {
    ledReviewOnly = $("ledReview").checked;
    ledLimit = 100;
    renderLedger();
  });
  $("ledAdd").addEventListener("click", () => openLedForm(null));
  $("ledCancel").addEventListener("click", () => {
    $("ledForm").style.display = "none";
    ledEditing = null;
    paymentBooking = null;
  });
  $("ledSave").addEventListener("click", saveLedger);
  $("ledCsv").addEventListener("click", exportLedgerCsv);
  [...PAYS.map((p) => p[2])].forEach((id) =>
    $(id).addEventListener("input", updateFormTotal),
  );
  // Checkout: clicking an empty payment field takes whatever is still unpaid, so one click picks the method.
  CHECKOUT_FIELDS.forEach((id) => $(id).addEventListener("focus", () => {
    if (!paymentBooking || Number($(id).value) || $(id).disabled) return;
    const left = checkoutRemaining();
    if (left > 0) { $(id).value = left; $(id).select(); updateFormTotal(); if (id === 'f_gift') splitGiftCardPayment(true); }
  }));
}

function pendingDeletionFor(saleId) {
  return cache.saleDeletionRequests.find(
    (request) => Number(request.sale_id) === Number(saleId) && request.status === "pending",
  );
}

async function requestSaleDeletion(row) {
  if (pendingDeletionFor(row.id)) return alert("Энэ борлуулалтын хүсэлт админы шийдвэрийг хүлээж байна.");
  const reason = prompt("Устгах шалтгаанаа бичнэ үү (заавал биш):", "");
  if (reason === null) return;

  const { data, error } = await sb
    .from("sale_deletion_requests")
    .insert({ sale_id: row.id, reason: reason.trim() || null })
    .select()
    .maybeSingle();
  if (error) return alert("Устгах хүсэлт илгээж чадсангүй: " + error.message);

  if (data) cache.saleDeletionRequests.unshift(data);
  renderLedger();
  renderSaleDeletionRequests();
  alert("Устгах хүсэлт админд илгээгдлээ. Зөвшөөрөгдөх хүртэл борлуулалт хэвээр байна.");
}

async function archiveSale(row) {
  if (!isAdminUser()) return;
  if (!confirm(`${row.customer_name || "Энэ"} борлуулалтыг устгах уу? Тайлангаас архивлагдана.`)) return;
  const { error } = await sb.from("sales").update({ archived_at: new Date().toISOString() }).eq("id", row.id);
  if (error) return alert("Устгаж чадсангүй: " + error.message);
  cache.sales = cache.sales.filter((sale) => Number(sale.id) !== Number(row.id));
  renderLedger();
  renderReports();
}

async function reviewSaleDeletion(request, status) {
  if (!isAdminUser()) return;
  const sale = cache.sales.find((row) => Number(row.id) === Number(request.sale_id));
  const verb = status === "approved" ? "зөвшөөрч борлуулалтыг устгах" : "татгалзах";
  if (!confirm(`${sale?.customer_name || "Энэ борлуулалтын"} хүсэлтийг ${verb} уу?`)) return;

  const { data, error } = await sb
    .from("sale_deletion_requests")
    .update({ status })
    .eq("id", request.id)
    .eq("status", "pending")
    .select()
    .maybeSingle();
  if (error) return alert("Хүсэлтийг шийдвэрлэж чадсангүй: " + error.message);
  if (!data) return alert("Хүсэлт өмнө нь шийдвэрлэгдсэн байна.");

  Object.assign(request, data);
  if (status === "approved") {
    cache.sales = cache.sales.filter((row) => Number(row.id) !== Number(request.sale_id));
  }
  renderSaleDeletionRequests();
  renderLedger();
  renderReports();
}

function renderSaleDeletionRequests() {
  const panel = $("saleDeletionPanel");
  const body = $("saleDeletionBody");
  if (!panel || !body) return;
  show(panel, isAdminUser());
  if (!isAdminUser()) return;

  const pending = cache.saleDeletionRequests.filter((request) => request.status === "pending");
  $("saleDeletionCount").textContent = pending.length
    ? `${pending.length} хүсэлт шийдвэр хүлээж байна`
    : "Шийдвэр хүлээсэн хүсэлт алга";
  body.innerHTML = "";
  if (!pending.length) {
    body.innerHTML = '<tr><td colspan="7"><div class="empty">Устгах хүсэлт алга байна.</div></td></tr>';
    return;
  }

  pending.forEach((request) => {
    const sale = cache.sales.find((row) => Number(row.id) === Number(request.sale_id));
    const staff = cache.staff.find((row) => Number(row.id) === Number(sale?.staff_id));
    const tr = document.createElement("tr");
    tr.appendChild(cell(sale?.sale_date || "—", "t-mono"));
    tr.appendChild(cell(sale?.customer_name || "—", "t-strong"));
    tr.appendChild(cell(sale?.services || "—"));
    tr.appendChild(cell(staff?.name || sale?.therapist || "—"));
    tr.appendChild(cell(request.reason || "Шалтгаан бичээгүй"));
    tr.appendChild(cell(fmtDate(request.created_at), "t-mono"));
    const actions = document.createElement("td");
    actions.style.cssText = "display:flex;gap:7px;flex-wrap:wrap";
    const approve = document.createElement("button");
    approve.className = "btn-sm primary";
    approve.textContent = "Зөвшөөрөх";
    approve.addEventListener("click", () => reviewSaleDeletion(request, "approved"));
    const reject = document.createElement("button");
    reject.className = "btn-sm ghost";
    reject.textContent = "Татгалзах";
    reject.addEventListener("click", () => reviewSaleDeletion(request, "rejected"));
    actions.append(approve, reject);
    tr.appendChild(actions);
    body.appendChild(tr);
  });
}

function checkoutRemaining() {
  const total = bookingUsage(paymentRows, cache.services).total;
  return total - CHECKOUT_FIELDS.reduce((sum, id) => sum + (Number($(id).value) || 0), 0);
}

function updateFormTotal() {
  const v = (id) => Number($(id).value) || 0;
  if (paymentBooking) {
    const total = bookingUsage(paymentRows, cache.services).total, left = checkoutRemaining();
    $("ledFormTotal").textContent = `${paymentRows.length} үйлчилгээ · Нийт ${money(total)} · ` +
      (left === total ? 'Төлбөрийн хэлбэрээ сонгож дүнгээ оруулна уу (хэд хэдэн хэлбэрээр хувааж болно)'
        : left > 0 ? `Оруулсан ${money(total - left)} · Үлдэгдэл ${money(left)}` : left < 0 ? `Нийт дүнгээс ${money(-left)} илүү байна` : 'Төлбөр бүрэн ✓');
    return;
  }
  const t =
    v("f_golomt") + v("f_khan") + v("f_cash") + v("f_invoice") + v("f_barter") - v("f_refund");
  $("ledFormTotal").textContent = "Нийт: " + money(t);
}

function syncSaleServiceList() {
  const list = $("f_svc_list");
  if (!list) return;
  list.replaceChildren(...listedServices().filter(s => s.active).map(s => { const o = document.createElement('option'); o.value = s.name; o.label = `${s.duration_minutes} мин · ${money(s.price)}`; return o; }));
  const input = $("f_svc");
  if (input.dataset.wired) return;
  input.dataset.wired = '1';
  input.addEventListener('change', () => {
    if (paymentBooking) return;
    const service = listedServices().find(s => s.name === input.value.trim());
    const paid = PAYS.reduce((sum, [, , id]) => sum + (Number($(id).value) || 0), 0);
    if (service && !paid) { $("f_cash").value = service.price; updateFormTotal(); }
  });
}

function openLedForm(row) {
  syncSaleServiceList();
  paymentBooking = null;
  paymentRows = [];
  setBookingCheckoutMode(false);
  if($('bookingPackageCheckout')) $('bookingPackageCheckout').hidden=true;
  $("ledgerFormHome").after($("ledForm"));
  $("ledSave").textContent = 'Хадгалах';
  $("f_date").readOnly = false;
  ['f_invoice','f_refund'].forEach(id => $(id).disabled = false);
  ledEditing = row;
  $("ledFormTitle").textContent = row ? "Борлуулалт засах" : "Шинэ борлуулалт";
  $("f_date").value = row ? row.sale_date : bookingDateToday();
  $("f_name").value = row ? row.customer_name || "" : "";
  $("f_phone").value = row?.phone || "";
  $("f_svc").value = row ? row.services || "" : "";
  $("f_note").value = row ? row.note || "" : "";
  $("f_internal").checked = row ? !!row.is_internal : false;
  $("f_staffamt").value = row ? row.therapist_amount || 0 : 0;
  $("f_gift").value = row ? row.gift_card || 0 : 0;
  PAYS.forEach(([k, , id]) => ($(id).value = row ? row[k] || 0 : 0));
  DEVICES.forEach(([k, , id]) => ($(id).value = row ? row[k] || 0 : 0));

  const sel = $("f_staff");
  sel.innerHTML = '<option value="">—</option>';
  cache.staff.filter((st) => st.active || Number(row?.staff_id) === Number(st.id)).forEach((st) => {
    const o = document.createElement("option");
    o.value = st.name;
    o.textContent = st.name;
    o.dataset.staffId = st.id;
    if (row && row.therapist === st.name) o.selected = true;
    sel.appendChild(o);
  });
  if (me.role === "staff") {
    const ownStaff = selectedSharedStaff() || cache.staff.find((staff) =>
      staff.user_id === me.id || String(staff.email || "").toLowerCase() === String(me.email || "").toLowerCase(),
    );
    const ownName = ownStaff?.name || me.full_name || me.email;
    if (![...sel.options].some((option) => option.value === ownName)) {
      const option = document.createElement("option");
      option.value = ownName;
      option.textContent = ownName;
      if (ownStaff) option.dataset.staffId = ownStaff.id;
      sel.appendChild(option);
    }
    sel.value = ownName;
    sel.disabled = true;
  } else {
    sel.disabled = false;
  }

  updateFormTotal();
  $("ledForm").style.display = "";
  $("ledForm").scrollIntoView({ behavior: "smooth", block: "nearest" });
}

let paymentRows = [];

function customerIsVip(booking) {
  const phone = normalizePhone(booking?.phone);
  return !!phone && cache.customers.some(c => c.is_vip && normalizePhone(c.phone) === phone);
}

// Unpaid, chargeable slots of the same customer/day as `booking` (fallback when no rows are passed).
function paymentGroup(booking) {
  const group = bookingGroups(cache.bookings).find(rows => rows.some(b => Number(b.id) === Number(booking.id))) || [booking];
  return group.filter(b => b.status !== 'cancelled' && b.payment_status !== 'paid' && b.booking_kind !== 'package');
}

function applyCheckoutResult(data) {
  for (const row of data.bookings || [data.booking]) {
    const current = cache.bookings.find(b => Number(b.id) === Number(row?.id));
    if (current) Object.assign(current, row);
  }
  for (const sale of data.sales || [data.sale]) if (sale) window.dispatchEvent(new CustomEvent('cryo:sale-saved', { detail: sale }));
}

async function recordInternalBooking(booking, control, rows = null) {
  const employee=bookingEmployee();
  if(!isAdminUser()&&!employee)return alert('Бүртгэх ажилтны нэрээ сонгоно уу.');
  const group=rows?.length?rows:paymentGroup(booking), usage=bookingUsage(group,cache.services);
  if(!group.length)return alert('Төлөх захиалга үлдээгүй байна.');
  if(!usage.total)return alert('Төхөөрөмжийн үндсэн үнийг тохируулна уу.');
  if(!confirm(`${booking.customer_name} · ${usage.label} · ${money(usage.total)}\n\nДотоод ажилтны хэрэглээ гэж бүртгэх үү? Үйлчилгээний үнийн дүн дотоод борлуулалтад орно (орлогод нэмэгдэхгүй).`))return;
  control.disabled=true;
  try{
    const sale={customer_name:booking.customer_name,staff_id:employee?.id||null,internal_amount:usage.total,is_internal:true,note:'Дотоод ажилтан'};
    if(isAdminUser()&&booking.booked_date)sale.sale_date=booking.booked_date;
    const {data,error}=await sb.rpc('pay_bookings',{p_booking_ids:group.map(b=>b.id),p_sale:sale});
    if(error)throw error;
    applyCheckoutResult(data);
    renderBookings();renderReports();
  }catch(error){alert(error.message);control.disabled=false;}
}

let giftCardChoices = [];
async function loadGiftCardChoices() {
  const select = $("f_gift_card"), field = $("f_gift_card_field");
  if (!select) return;
  select.replaceChildren(new Option('Бүртгэлгүй карт / сонгохгүй', ''));
  giftCardChoices = [];
  try {
    const [cards, uses] = await Promise.all([
      sb.from('gift_cards').select('id,code,recipient_name,recipient_phone,amount').is('archived_at', null),
      fetchAll(() => sb.from('gift_card_uses').select('card_id,amount').order('id')),
    ]);
    if (cards.error || uses.error) return; // register not installed yet
    giftCardChoices = (cards.data || []).map(card => ({ ...card, balance: Number(card.amount) - (uses.data || []).filter(u => Number(u.card_id) === Number(card.id)).reduce((n, u) => n + Number(u.amount), 0) })).filter(card => card.balance > 0);
    let search = $("f_gift_card_search"), hint = $("f_gift_card_hint");
    if (!search) {
      search = document.createElement('input'); search.id = 'f_gift_card_search'; search.type = 'search'; search.className = 'ctl'; search.autocomplete = 'off';
      search.placeholder = 'Нэр, утас эсвэл картын дугаараар хайх'; search.style.marginBottom = '6px';
      hint = document.createElement('small'); hint.id = 'f_gift_card_hint';
      select.before(search); select.after(hint);
      search.addEventListener('input', () => fill(true));
      select.addEventListener('change', () => splitGiftCardPayment(false, true));
      $("f_gift").addEventListener('input', () => splitGiftCardPayment(true));
    }
    function fill(pickFirst = false) {
      const query = search.value.trim(), digits = query.replace(/\s/g, ''), keep = select.value;
      const rows = giftCardChoices.filter(card => !query || matchesName(card.recipient_name, query) || matchesName(card.code, query) || (digits && String(card.recipient_phone || '').replace(/\s/g, '').includes(digits)));
      select.replaceChildren(new Option(rows.length || !query ? 'Бүртгэлгүй карт / сонгохгүй' : 'Карт олдсонгүй', ''));
      rows.forEach(card => select.add(new Option(`${card.code} · ${card.recipient_name} · үлдэгдэл ${money(card.balance)}`, String(card.id))));
      select.value = rows.some(card => String(card.id) === keep) ? keep : (pickFirst && query && rows.length === 1 ? String(rows[0].id) : '');
      if (pickFirst) splitGiftCardPayment(false, !!select.value);
    }
    search.value = '';
    fill();
    const phone = normalizePhone(paymentBooking?.phone);
    const own = giftCardChoices.filter(card => phone && normalizePhone(card.recipient_phone) === phone);
    if (own.length === 1 && Number($("f_gift").value) > 0) select.value = String(own[0].id);
    splitGiftCardPayment();
  } finally { field.hidden = !paymentBooking; }
}

// A chosen card pays what it holds; anything above it becomes an extra payment taken today.
function splitGiftCardPayment(typed = false, force = false) {
  const hint = $("f_gift_card_hint");
  if (!hint || !paymentBooking) return;
  const card = giftCardChoices.find(item => String(item.id) === $("f_gift_card").value);
  const total = bookingUsage(paymentRows, cache.services).total;
  const gift = Number($("f_gift").value) || 0;
  if (card && (gift > 0 || force) && !typed) {
    const fromCard = Math.min(total, card.balance), extra = total - fromCard;
    $("f_gift").value = fromCard;
    const others = ['f_golomt','f_khan','f_cash','f_invoice','f_barter'], paid = others.reduce((n, id) => n + (Number($(id).value) || 0), 0);
    if (paid > extra) others.forEach(id => { $(id).value = 0; });
  }
  const now = Number($("f_gift").value) || 0, extraNow = Math.max(0, total - now);
  updateFormTotal();
  hint.textContent = !card ? '' : now > card.balance ? `Картын үлдэгдэл ${money(card.balance)} — түүнээс ихийг хасахгүй.`
    : extraNow > 0 ? `Картаас ${money(now)} · Нэмэлт төлбөр ${money(extraNow)} — төлбөрийн хэлбэрээ сонгож оруулна, өнөөдрийн борлуулалтад орно.` : `Картаас ${money(now)} хасагдана · үлдэгдэл ${money(card.balance - now)}.`;
}

function setBookingCheckoutMode(on, usage = null) {
  if ($("f_gift_card_field")) $("f_gift_card_field").hidden = !on;
  const deviceGrid = $("f_cabin").closest('.form-grid');
  const deviceTitle = deviceGrid.previousElementSibling;
  // Devices come from the booked services; staff never re-enter them.
  DEVICES.forEach(([, , id]) => { $(id).readOnly = on; $(id).closest('.field').hidden = on; });
  deviceTitle.textContent = on ? 'Ашигласан төхөөрөмж (захиалгаас автоматаар)' : 'Ашигласан төхөөрөмж';
  let summary = $("bookingCheckoutDevices");
  if (!summary) {
    summary = document.createElement('div');
    summary.id = 'bookingCheckoutDevices';
    summary.className = 'booking-device-tabs';
    deviceGrid.before(summary);
  }
  summary.hidden = !on;
  summary.replaceChildren();
  if (on && usage) {
    for (const part of usage.label.split(' + ').filter(Boolean)) {
      const chip = document.createElement('span'); chip.className = 'chip-btn on'; chip.textContent = part; summary.appendChild(chip);
    }
  }
  // pay_bookings() stores 0 for «Ажилтны дүн», so do not ask for it here; «Өдрийн бүртгэл» fills it in.
  ['f_refund','f_internal_amount','f_staffamt'].forEach(id => { $(id).closest('.field').hidden = on; });
  $("f_internal").closest('label').hidden = on;
  $("f_svc").readOnly = on; $("f_name").readOnly = on; $("f_phone").readOnly = on;
}

async function openBookingPayment(booking, rows = null, method = 'cash') {
  const employee=bookingEmployee();
  if (!isAdminUser() && !employee) return alert('Бүртгэх ажилтны нэрээ сонгоно уу.');
  const group = rows?.length ? rows : paymentGroup(booking);
  if (!group.length) return alert('Төлөх захиалга үлдээгүй байна.');
  if(todayFinanceEnabled()){
    const {data,error}=await sb.rpc('cryo_receivable_list',{p_staff_id:employee?.id||null,p_booking_ids:group.map(x=>x.id),p_limit:Math.min(100,group.length)});
    if(error)return alert('Төлбөр давхардах эсэхийг шалгаж чадсангүй. Дахин оролдоно уу.');
    const selected=new Set(group.map(x=>Number(x.id)));
    const claim=(Array.isArray(data)?data:[]).find(x=>selected.has(Number(x.booking_id)));
    if(claim){
      $("todayMoney").hidden=false;$("todayMoney").open=true;
      $("todayMoneySearch").value=claim.booking_ref||claim.customer_label;
      $("todayMoneyRefresh").click();$("todayMoney").scrollIntoView({block:'nearest'});
      return;
    }
  }
  openLedForm(null);
  paymentBooking=booking;
  paymentRows=group;
  $("bookingPaymentHost").appendChild($("ledForm"));
  $("ledFormTitle").textContent=`Төлбөр бүртгэх · ${booking.customer_name} · ${group.length} цаг`;
  let packageButton=$('bookingPackageCheckout');
  if(!packageButton){packageButton=document.createElement('button');packageButton.id='bookingPackageCheckout';packageButton.className='btn-sm primary';packageButton.type='button';$('ledFormTitle').after(packageButton);}
  packageButton.hidden=false;packageButton.textContent='Багц сонгох / авсан багцаа ашиглах';
  packageButton.onclick=()=>{switchView('packages');$('ledForm').style.display='none';window.dispatchEvent(new CustomEvent('cryo:package-checkout',{detail:booking}));};
  $("ledSave").textContent='Төлсөн';
  // Staff record today's takings; an administrator back-filling a past slot records it on the visit day.
  $("f_date").value=isAdminUser() && booking.booked_date ? booking.booked_date : bookingDateToday();
  $("f_date").readOnly=!isAdminUser();
  $("f_name").value=booking.customer_name || '';
  $("f_phone").value=booking.phone || '';
  $("f_note").value=booking.note || '';
  $("f_refund").value=0;$("f_refund").disabled=true;$("f_invoice").value=0;
  const usage=bookingUsage(group,cache.services);
  $("f_svc").value=usage.label;
  // No method is pre-selected: staff choose bank, cash, invoice, barter or gift card, or split across several.
  $("f_cash").value=0; $("f_gift").value=method === 'gift' ? usage.total : 0;
  updateFormTotal();
  DEVICES.forEach(([key,,id])=>{$(id).value=usage.counts[key]||0;});
  setBookingCheckoutMode(true, usage);
  loadGiftCardChoices();
  $("ledForm").scrollIntoView({behavior:'smooth',block:'nearest'});
}

/* ── admin: correct an existing appointment (customer, device, time) ── */
async function deleteBooking(booking, button) {
  if (!staffCanDelete(booking.booked_date)) return alert('Ажилтан зөвхөн өнөөдөр, маргаашийн захиалгыг устгана.');
  const paid = booking.payment_status === 'paid';
  if (paid && !isAdminUser()) return alert('Төлбөр бүртгэгдсэн захиалгыг зөвхөн админ устгана.');
  const what = `${booking.customer_name} · ${booking.service || ''} · ${booking.booked_date || ''} ${booking.booked_time || ''}`;
  if (!confirm(`${what}\n\nЭнэ захиалгыг бүрмөсөн устгах уу?${paid ? '\n\nТөлбөр нь бүртгэгдсэн: борлуулалтын бичлэг архивлагдаж, тайлангаас хасагдана.' : ''}`)) return;
  button.disabled = true;
  try {
    const { data, error } = await sb.rpc('delete_booking', { p_booking_id: booking.id });
    if (error) throw error;
    cache.bookings = cache.bookings.filter(row => Number(row.id) !== Number(booking.id));
    if (data?.sale_id) cache.sales = cache.sales.filter(sale => Number(sale.id) !== Number(data.sale_id));
    renderBookings(); renderOverview(); renderReports(); renderLedger();
  } catch (error) { alert('Устгаж чадсангүй: ' + error.message); button.disabled = false; }
}

function openBookingEdit(booking) {
  if (!staffCanChange(booking.booked_date)) return alert('Ажилтан өнөөдрөөс эхлэн 30 хоногийн доторх захиалгыг засна.');
  let panel = $("bkEditForm");
  if (!panel) {
    panel = document.createElement('div');
    panel.className = 'panel'; panel.id = 'bkEditForm';
    panel.innerHTML = `<div class="panel-head"><div class="panel-title" id="bkEditTitle">Захиалга засах</div></div>
      <div class="form-grid">
        <div class="field"><label for="bkEditName">Үйлчлүүлэгч *</label><input class="ctl" id="bkEditName" maxlength="200" autocomplete="off"></div>
        <div class="field"><label for="bkEditPhone">Утас *</label><input class="ctl" id="bkEditPhone" type="tel" maxlength="30"></div>
        <div class="field"><label for="bkEditService">Төхөөрөмж *</label><select class="ctl" id="bkEditService"></select></div>
        <div class="field"><label for="bkEditDate">Өдөр *</label><input class="ctl" id="bkEditDate" type="date"></div>
        <div class="field"><label for="bkEditTime">Цаг *</label><input class="ctl" id="bkEditTime" type="time" step="1800"></div>
        <div class="field"><label for="bkEditNote">Тэмдэглэл</label><input class="ctl" id="bkEditNote" maxlength="1000"></div>
      </div>
      <p class="page-sub">Өнгөрсөн цагийн захиалгыг засаж, хоосон үлдсэн цагт нөхөж бүртгэж болно. Төлөгдсөн захиалгын төхөөрөмж, цагийг өөрчлөхгүй.</p>
      <div class="form-actions"><button class="btn-sm primary" id="bkEditSave">Хадгалах</button><button class="btn-sm ghost" id="bkEditCancel">Болих</button><span id="bkEditStatus" role="status"></span></div>`;
    $("bookingPaymentHost").before(panel);
    customerPicker($("bkEditName"),()=>previousCustomers(cache.customers,cache.bookings,cache.sales),c=>{if(c)$("bkEditPhone").value=c.phone||'';});
    $("bkEditCancel").onclick = () => { panel.hidden = true; };
  }
  panel.hidden = false;
  $("bkEditTitle").textContent = `Захиалга засах · ${booking.ref}`;
  $("bkEditStatus").textContent = '';
  $("bkEditName").value = booking.customer_name || '';
  $("bkEditPhone").value = booking.phone || '';
  $("bkEditNote").value = booking.note || '';
  $("bkEditDate").value = booking.booked_date || '';
  $("bkEditTime").value = booking.booked_time || '';
  const svc = $("bkEditService"); svc.replaceChildren();
  listedServices().filter(s => s.active || Number(s.id) === Number(booking.service_id))
    .sort((a, b) => calendarOf(a) - calendarOf(b) || Number(!!a.parent_id) - Number(!!b.parent_id) || Number(a.sort) - Number(b.sort))
    .forEach(s => svc.add(new Option((s.parent_id ? '— ' : '') + s.name, String(s.id))));
  svc.value = String(booking.service_id || '');
  { const days = isAdminUser() ? null : staffBookingDays(); $("bkEditDate").min = days ? days[1] : ''; $("bkEditDate").max = days ? days.at(-1) : ''; }
  const paid = booking.payment_status === 'paid';
  ['bkEditService','bkEditDate','bkEditTime'].forEach(id => { $(id).disabled = paid; });
  $("bkEditSave").onclick = async () => {
    const button = $("bkEditSave");
    if (button.disabled) return;
    const name = $("bkEditName").value.trim().replace(/\s+/g,' '), phone = $("bkEditPhone").value.trim();
    if (!name || !phone) return alert('Үйлчлүүлэгчийн нэр, утсыг оруулна уу.');
    const patch = { customer_name: name, phone, note: $("bkEditNote").value.trim() || null };
    if (!paid) {
      if (!$("bkEditDate").value || !$("bkEditTime").value) return alert('Өдөр, цагаа оруулна уу.');
      if (!staffCanChange($("bkEditDate").value)) return alert('Ажилтан өнөөдрөөс эхлэн 30 хоногийн доторх цаг руу засна.');
      patch.service_id = Number(svc.value);
      patch.starts_at = `${$("bkEditDate").value}T${$("bkEditTime").value.slice(0,5)}:00+08:00`;
    }
    button.disabled = true;
    try {
      const { data, error } = await sb.rpc('edit_booking', { p_booking_id: booking.id, p_patch: patch });
      if (error) throw error;
      Object.assign(booking, data);
      panel.hidden = true;
      await refreshCustomers();
      renderBookings(); renderOverview();
    } catch (error) {
      $("bkEditStatus").textContent = (error.code === '23P01' || /overlap|bookings_no_device_overlap/.test(error.message || '')) ? 'Тухайн цаг өөр захиалгатай давхцаж байна.' : 'Хадгалж чадсангүй: ' + error.message;
    } finally { button.disabled = false; }
  };
  panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  $("bkEditName").focus();
}

// A typed name + phone that is not yet registered becomes a customer; an existing phone reuses its record.
async function ensureCustomer(name, rawPhone) {
  const fullName = String(name || '').trim().replace(/\s+/g, ' ');
  const phone = normalizePhone(rawPhone);
  if (!fullName) throw new Error('Үйлчлүүлэгчийн нэр оруулна уу.');
  if (phone.length !== 8) throw new Error('Утасны дугаарыг 8 оронтой оруулна уу.');
  const known = cache.customers.find(c => normalizePhone(c.phone) === phone);
  if (known) return known;
  const { data, error } = await sb.from('customers').insert({ full_name: fullName, phone, source: 'manual' }).select('*').single();
  if (error) {
    await refreshCustomers();
    const existing = cache.customers.find(c => normalizePhone(c.phone) === phone);
    if (existing) return existing;
    throw new Error('Үйлчлүүлэгч бүртгэж чадсангүй: ' + error.message);
  }
  cache.customers.unshift(data);
  renderCustomers();
  return data;
}

async function refreshCustomers() {
  const { data, error } = await fetchAll(() => sb.from('customers').select('*').order('updated_at', { ascending: false }).order('id', { ascending: false }));
  if (!error) { cache.customers = data || []; renderCustomers(); }
}

/* ══════════════════════════════════════════════════════════════
   SERVICE OPERATIONS — staff, attendance, inventory
   ══════════════════════════════════════════════════════════════ */
let staffEditing = null;

function wireStaff() {
  $("staffAdd")?.addEventListener("click", () => openStaffForm());
  $("staffCancel")?.addEventListener("click", () => show($("staffForm"), false));
  $("staffSave")?.addEventListener("click", saveStaff);
}

function openStaffForm(row = null) {
  staffEditing = row;
  $("st_name").value = row?.name || "";
  $("st_title").value = row?.title || "";
  $("st_phone").value = row?.phone || "";
  $("st_email").value = row?.email || "";
  $("st_code").value = row?.employee_code || "";
  $("st_active").checked = row ? row.active !== false : true;
  show($("staffForm"));
  $("st_name").focus();
}

async function saveStaff() {
  const email = $("st_email").value.trim().toLowerCase();
  const patch = {
    name: $("st_name").value.trim(), title: $("st_title").value.trim() || null,
    phone: $("st_phone").value.trim() || null, employee_code: $("st_code").value.trim() || null,
    email: email || null, active: $("st_active").checked,
  };
  if (!patch.name) return alert("Ажилтны нэрийг оруулна уу.");
  if (patch.active && !patch.email) return alert("Ажилтны нэвтрэх и-мэйл хаягийг оруулна уу.");
  if (patch.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(patch.email)) return alert("И-мэйл хаяг буруу байна.");
  const duplicate = cache.staff.find((row) => row.id !== staffEditing?.id && row.active && String(row.email || "").toLowerCase() === patch.email);
  if (patch.email && duplicate) return alert("Энэ и-мэйл өөр ажилтанд бүртгэлтэй байна.");
  const query = staffEditing
    ? sb.from("staff").update(patch).eq("id", staffEditing.id)
    : sb.from("staff").insert({ ...patch, sort: cache.staff.length + 1 });
  const { data, error } = await query.select().maybeSingle();
  if (error) return alert("Хадгалж чадсангүй: " + error.message);
  if (staffEditing) Object.assign(staffEditing, data || patch); else if (data) cache.staff.push(data);
  show($("staffForm"), false); staffEditing = null; renderStaff();
}

function renderStaff() {
  const body = $("staffBody"); if (!body) return;
  const rows = cache.staff.filter((staff) => staff.active);
  const archived = cache.staff.length - rows.length;
  $("staffSub").textContent = `${rows.length} идэвхтэй ажилтан${archived ? ` · ${archived} архивласан` : ""}`;
  body.innerHTML = "";
  if (!rows.length) return void (body.innerHTML = '<tr><td colspan="9"><div class="empty">Идэвхтэй ажилтан бүртгэгдээгүй байна.</div></td></tr>');
  rows.forEach((row) => {
    const tr = document.createElement("tr");
    [row.employee_code || "—", row.name, row.title || "—", row.phone || "—", row.email || "—"].forEach((value, i) => tr.appendChild(cell(value, i === 1 ? "t-strong" : "")));
    const names = [row.name, ...(row.aliases || [])].map((name) => String(name).toLowerCase());
    const workedDays = new Set([...cache.attendance, ...cache.workdays].filter((a) => a.staff_id === row.id || (!a.staff_id && names.includes(String(a.staff_name).toLowerCase()))).map(a=>a.work_date)).size;
    const salesTotal = cache.sales.filter((s) => s.staff_id === row.id || (!s.staff_id && names.includes(String(s.therapist).toLowerCase()))).reduce((sum, sale) => sum + rowTotal(sale), 0);
    tr.appendChild(cell(`${workedDays} өдөр`, "t-mono"));
    tr.appendChild(cell(money(salesTotal), "t-mono t-strong"));
    tr.appendChild(cell(row.active ? "Идэвхтэй" : "Идэвхгүй", row.active ? "status-ok" : ""));
    const td = document.createElement("td");
    const actions = document.createElement("div"); actions.className = "row-actions";
    const edit = document.createElement("button"); edit.className = "btn-sm ghost"; edit.textContent = "Засах"; edit.onclick = () => openStaffForm(row); actions.appendChild(edit);
    if (row.active) {
      const remove = document.createElement("button"); remove.className = "btn-sm danger"; remove.textContent = "Устгах"; remove.onclick = () => removeStaff(row); actions.appendChild(remove);
    }
    td.appendChild(actions); tr.appendChild(td); body.appendChild(tr);
  });
}

async function removeStaff(row) {
  if (!confirm(`${row.name} ажилтны эрхийг цуцалж, идэвхтэй жагсаалтаас хасах уу? Өмнөх борлуулалт, ирцийн тайлан хадгалагдана.`)) return;
  const { data, error } = await sb.from("staff").update({ active: false, email: null, user_id: null }).eq("id", row.id).select().maybeSingle();
  if (error) return alert("Ажилтныг хасаж чадсангүй: " + error.message);
  Object.assign(row, data || { active: false, email: null, user_id: null });
  renderStaff();
  fillAttendanceFilters();
}

let attendanceEditing = null;

function wireAttendance() {
  $("attAdd")?.addEventListener("click", () => openAttendanceForm());
  $("attCancel")?.addEventListener("click", closeAttendanceForm);
  $("attFormCancel")?.addEventListener("click", closeAttendanceForm);
  $("attSave")?.addEventListener("click", saveAttendance);
  $("attMarkLeft")?.addEventListener("click", markSelectedStaffLeft);
  $("attSelectAll")?.addEventListener("click", toggleAllAttendanceStaff);
  $("attViewDate")?.addEventListener("change", (event) => {
    selectedAttendanceDate = event.target.value || localDateKey(new Date());
    renderAttendance();
  });
  $("attPrevDay")?.addEventListener("click", () => shiftAttendanceDate(-1));
  $("attNextDay")?.addEventListener("click", () => shiftAttendanceDate(1));
  $("attToday")?.addEventListener("click", () => {
    selectedAttendanceDate = localDateKey(new Date());
    renderAttendance();
  });
  $("att_staff")?.addEventListener("change", (event) => {
    if (!attendanceEditing && event.target.value) $("att_day").value = nextWorkdayNumber(event.target.value);
  });
  $("attYear")?.addEventListener("change", (event) => {
    attendanceYear = event.target.value;
    renderAttendance();
  });
  $("attStaff")?.addEventListener("change", (event) => {
    attendanceStaff = event.target.value;
    renderAttendance();
  });
}

let attendanceElapsedTimer = null;
const attendanceSelection = new Set();

function attendanceBatchStorageKey() {
  return `cryo-attendance-batch-${localDateKey(new Date())}`;
}

function storedAttendanceBatchIds() {
  try {
    const ids = JSON.parse(localStorage.getItem(attendanceBatchStorageKey()) || "[]");
    return Array.isArray(ids) ? ids.map(Number).filter(Number.isFinite) : [];
  } catch (_) {
    return [];
  }
}

async function confirmTodayAttendanceSelection(button) {
  const today = localDateKey(new Date());
  const selectedStaff = cache.staff.filter((staff) => staff.active && attendanceSelection.has(Number(staff.id)));
  if (!selectedStaff.length) return alert("Өнөөдөр ажиллах хүнээс дор хаяж нэгийг сонгоно уу.");
  button.disabled = true;
  const payload = selectedStaff.map((staff) => ({
      work_date: today,
      staff_id: staff.id,
      staff_name: staff.name,
      user_id: me.id,
      workday_number: nextWorkdayNumber(staff.id),
      clock_in: null,
  }));
  const result = await sb.from("attendance").insert(payload).select();
  if (result.error) {
    button.disabled = false;
    if (result.error.code === "23505") return renderAttendance();
    return alert("Ирц бүртгэж чадсангүй: " + result.error.message);
  }
  const rows = result.data || [];
  cache.attendance.unshift(...rows);
  localStorage.setItem(attendanceBatchStorageKey(), JSON.stringify(rows.map((row) => row.id)));
  attendanceSelection.clear();
  renderAttendance();
}

async function updateAttendanceBatch(rows, action, button) {
  const ids = rows.map((row) => row.id).filter(Boolean);
  if (!ids.length) return;
  button.disabled = true;
  const result = await sb.from("attendance")
    .update(action === "start" ? { clock_in: new Date().toISOString() } : { clock_out: new Date().toISOString() })
    .in("id", ids)
    .select();
  if (result.error) {
    button.disabled = false;
    return alert(action === "start" ? "Ажлын цаг эхлүүлж чадсангүй: " + result.error.message : "Ажлын цаг хааж чадсангүй: " + result.error.message);
  }
  (result.data || []).forEach((updated) => {
    const current = cache.attendance.find((row) => Number(row.id) === Number(updated.id));
    if (current) Object.assign(current, updated);
  });
  renderAttendance();
}

function renderAttendance() {
  const body = $("attBody"); if (!body) return;
  syncAttendanceFilters();
  const day = isAdminUser() ? (selectedAttendanceDate || localDateKey(new Date())) : localDateKey(new Date());
  if ($("attViewDate")) $("attViewDate").value = day;
  renderAttendanceStaffChecks();
  const baseRows = allAttendanceRows()
    .filter((row) => String(row.work_date || "").slice(0, 10) === day)
    .sort((a, b) => String(b.work_date).localeCompare(String(a.work_date)) || Number(b.workday_number || 0) - Number(a.workday_number || 0));
  const attendanceRowsWithStatus=baseRows.map(row=>{
    const status=cache.dailyStatus.find(item=>item.work_date===day&&Number(item.staff_id)===Number(row.staff_id));
    return {...row,daily_note:status?.note};
  });
  cache.dailyStatus.filter(status=>status.work_date===day&&!baseRows.some(row=>Number(row.staff_id)===Number(status.staff_id))).forEach(status=>attendanceRowsWithStatus.push({...status,daily_status:status.status,daily_note:status.note}));
  let attendanceRows=attendanceRowsWithStatus.sort((a,b)=>String(a.staff_name||'').localeCompare(String(b.staff_name||''),'mn')||String(a.clock_in||'').localeCompare(String(b.clock_in||'')));
  const chosenStaff = selectedSharedStaff();
  if (!isAdminUser() && chosenStaff && !isSharedStaffAccount()) attendanceRows = attendanceRows.filter((row) => Number(row.staff_id) === Number(chosenStaff.id));
  renderAttendanceSelfService();
  $("attSub").textContent = `${fmtDate(day)} · ${new Set(attendanceRows.map(row=>row.staff_id||row.staff_name)).size} ажилтан · ${attendanceRows.length} ирцийн бүртгэл`;
  if ($("attStatusTitle")) $("attStatusTitle").textContent = `${fmtDate(day)}-нд гарсан ажилтан`;
  renderAttendanceKpis(attendanceRows);
  body.innerHTML = "";
  if (!attendanceRows.length) return void (body.innerHTML = `<tr><td colspan="9"><div class="empty">${fmtDate(day)}-ны ээлж, ирцийн мэдээлэл алга байна.</div></td></tr>`);
  attendanceRows.forEach((row) => {
    const end = row.clock_out ? new Date(row.clock_out) : null;
    const tr = document.createElement("tr");
    tr.appendChild(cell(fmtDate(row.work_date), "t-mono t-strong"));
    tr.appendChild(cell(row.staff_name, "t-strong"));
    tr.appendChild(cell(row.workday_number ? `${row.workday_number} дэх` : "—", "t-mono"));
    tr.appendChild(cell(formatAttendanceTime(row.clock_in), "t-mono t-strong"));
    tr.appendChild(cell(formatAttendanceTime(row.clock_out), "t-mono"));
    tr.appendChild(cell(formatAttendanceDuration(row.clock_in, row.clock_out), "t-mono"));
    const statusCell = document.createElement("td");
    const status = attendanceStatus(row, end);
    const pill = document.createElement("span");
    pill.className = `pill ${status.className}`;
    pill.textContent = status.label;
    statusCell.appendChild(pill);
    tr.appendChild(statusCell);
    tr.appendChild(cell(row.daily_note || row.note || "—"));
    const actions = document.createElement("td");
    if (isAdminUser() && !row.__directory && row.__table) {
      const edit = document.createElement("button");
      edit.className = "btn-sm ghost"; edit.textContent = "Засах";
      edit.addEventListener("click", () => openAttendanceForm(row));
      const remove = document.createElement("button");
      remove.className = "btn-sm danger"; remove.textContent = "Устгах";
      remove.addEventListener("click", () => deleteAttendance(row));
      actions.className = "row-actions";
      actions.append(edit, remove);
    }
    tr.appendChild(actions);
    body.appendChild(tr);
  });
}

function shiftAttendanceDate(amount) {
  const date = new Date(`${selectedAttendanceDate || localDateKey(new Date())}T12:00:00`);
  date.setDate(date.getDate() + amount);
  selectedAttendanceDate = localDateKey(date);
  renderAttendance();
}

function renderAttendanceKpis(rows) {
  const host = $("attKpis");
  if (!host) return;
  const latest=new Map();rows.forEach(row=>{const key=row.staff_id||row.staff_name;const old=latest.get(key);if(!old||String(row.clock_in||'')>=String(old.clock_in||''))latest.set(key,row);});
  const people=[...latest.values()];
  const left=people.filter(row=>row.clock_out||row.daily_status==='left').length;
  const active=people.filter(row=>row.clock_in&&!row.clock_out).length;
  const totalMinutes = rows.reduce((sum, row) => sum + attendanceMinutes(row.clock_in, row.clock_out), 0);
  host.innerHTML = [
    ["Бүртгэлтэй хүн", people.length, "Тухайн өдрийн ирц"],
    ["Ээлжтэй", active, "Одоогоор гараагүй"],
    ["Гарсан", left, "Ээлж дууссан"],
    ["Нийт цаг", formatMinutes(totalMinutes), "Бүртгэгдсэн хугацаа"],
  ].map(([label, value, note]) => `<div class="kpi"><div class="kpi-label">${label}</div><div class="kpi-value">${value}</div><div class="kpi-note">${note}</div></div>`).join("");
}

function formatAttendanceTime(value) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

function attendanceMinutes(start, end) {
  if (!start || !end) return 0;
  const minutes = Math.floor((new Date(end) - new Date(start)) / 60000);
  return Number.isFinite(minutes) && minutes > 0 ? minutes : 0;
}

function formatMinutes(minutes) {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return hours ? `${hours}ц ${rest}м` : `${rest}м`;
}

function formatAttendanceDuration(start, end) {
  return start && end ? formatMinutes(attendanceMinutes(start, end)) : "—";
}

function currentAttendanceSession(staffId,day){return cache.attendance.filter(row=>row.work_date===day&&Number(row.staff_id)===Number(staffId)).sort((a,b)=>Number(Boolean(a.clock_out))-Number(Boolean(b.clock_out))||Number(b.id)-Number(a.id))[0];}

function renderAttendanceSelfService() {
  const panel = $("staffAttendancePanel");
  if (!panel || isAdminUser()) return;
  const today = localDateKey(new Date());
  const host = $("attSelfStaffChecks");
  if (!host) return;
  if (attendanceElapsedTimer) clearInterval(attendanceElapsedTimer);
  attendanceElapsedTimer = null;
  host.innerHTML = "";
  const employee = selectedSharedStaff() || cache.staff.find((staff) =>
    staff.active && (staff.user_id === me.id || String(staff.email || "").toLowerCase() === String(me.email || "").toLowerCase()),
  );
  host.className = "attendance-name-picker";

  if (isSharedStaffAccount()) {
    const activeStaff = cache.staff.filter((staff) => staff.active);
    const grid = document.createElement("div");
    grid.className = "attendance-name-grid";
    activeStaff.forEach((staff) => {
      const staffRow = currentAttendanceSession(staff.id, today);
      const label = document.createElement("label");
      label.className = "attendance-name-option";
      const radio = document.createElement("input");
      radio.type = "radio";
      radio.name = "attendance_employee";
      radio.value = String(staff.id);
      radio.checked = Number(employee?.id) === Number(staff.id);
      radio.addEventListener("change", () => setSharedStaffSelection(radio.value));
      const name = document.createElement("span");
      name.textContent = staff.name;
      const status = document.createElement("span");
      status.className = "attendance-name-status";
      if (staffRow?.clock_out) {
        status.textContent = "Гарсан";
        status.classList.add("is-out");
      } else if (staffRow?.clock_in) {
        status.textContent = "Ирсэн";
        status.classList.add("is-in");
      } else {
        status.textContent = "Бүртгээгүй";
      }
      label.append(radio, name, status);
      grid.appendChild(label);
    });
    host.appendChild(grid);
  }

  if (!employee) {
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = "Өөрийн нэрийг сонгоод ирцээ бүртгэнэ үү.";
    host.appendChild(empty);
    const registered = new Set(cache.attendance.filter((item) => item.work_date === today && item.clock_in).map(item=>item.staff_id)).size;
    $("attSelfStatus").textContent = `Өнөөдөр ${registered} ажилтан ирсэн цагаа бүртгэсэн`;
    return;
  }

  const row = currentAttendanceSession(employee.id, today);
  const session = document.createElement("div");
  session.className = "attendance-work-session";
  session.innerHTML = `<div class="attendance-session-date"></div><div class="attendance-session-names"></div><div class="attendance-session-timer" aria-live="polite">00:00:00</div><div class="attendance-session-caption"></div><button type="button" class="attendance-session-action"></button>`;
  host.appendChild(session);
  session.querySelector(".attendance-session-date").textContent = fmtDate(today);
  session.querySelector(".attendance-session-names").textContent = employee.name;
  const timer = session.querySelector(".attendance-session-timer");
  const caption = session.querySelector(".attendance-session-caption");
  const actionButton = session.querySelector(".attendance-session-action");

  if (!row || !row.clock_in) {
    caption.textContent = "Ажилдаа ирсэн үедээ доорх товчийг дарна.";
    actionButton.textContent = "Ирсэн цаг бүртгэх";
    actionButton.addEventListener("click", () => startIndividualAttendance(employee, actionButton, row));
  } else if (!row.clock_out) {
    const refreshTimer = () => { timer.textContent = formatElapsedDuration(row.clock_in, new Date().toISOString()); };
    refreshTimer();
    attendanceElapsedTimer = setInterval(refreshTimer, 1000);
    caption.textContent = `${formatAttendanceTime(row.clock_in)}-д ирсэн`;
    actionButton.textContent = "Гарсан цаг бүртгэх";
    actionButton.classList.add("is-finish");
    actionButton.addEventListener("click", () => finishIndividualAttendance(row, actionButton));
  } else {
    timer.textContent = formatElapsedDuration(row.clock_in, row.clock_out);
    caption.textContent = `${formatAttendanceTime(row.clock_in)}-д ирж, ${formatAttendanceTime(row.clock_out)}-д гарсан`;
    actionButton.textContent = "Дахин ирсэн цаг бүртгэх";
    actionButton.addEventListener("click", () => startIndividualAttendance(employee, actionButton));
  }
  $("attSelfStatus").textContent = `${employee.name} · ирц тусдаа бүртгэгдэнэ`;
}

async function startIndividualAttendance(employee, button) {
  if(button.disabled)return;
  button.disabled=true;
  const result=await sb.rpc('start_employee_attendance',{p_staff_id:employee.id});
  if(result.error){button.disabled=false;return alert('Ирсэн цаг бүртгэж чадсангүй: '+result.error.message);}
  const row=Array.isArray(result.data)?result.data[0]:result.data;
  const current=cache.attendance.find(item=>Number(item.id)===Number(row.id));
  if(current)Object.assign(current,row);else cache.attendance.unshift(row);
  if(isSharedStaffAccount())return setSharedStaffSelection('');
  renderAttendance();
}

async function finishIndividualAttendance(row, button) {
  button.disabled = true;
  const result = await sb.from("attendance")
    .update({ clock_out: new Date().toISOString() })
    .eq("id", row.id)
    .is("clock_out", null)
    .not("clock_in", "is", null)
    .select()
    .maybeSingle();
  if (result.error) {
    button.disabled = false;
    return alert("Гарсан цаг бүртгэж чадсангүй: " + result.error.message);
  }
  if (result.data) Object.assign(row, result.data);
  if (isSharedStaffAccount()) return setSharedStaffSelection("");
  renderAttendance();
}

function formatElapsedDuration(start, end) {
  if (!start || !end) return "00:00:00";
  const seconds = Math.max(0, Math.floor((new Date(end) - new Date(start)) / 1000));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = seconds % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(rest).padStart(2, "0")}`;
}

function localDateKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function attendanceStatus(row, end) {
  if (row.daily_status === "left") return { label: "Гарсан", className: "st-done" };
  const note = String(row.note || "").toLowerCase();
  if (note.includes("шилжүүл")) return { label: "Өөр хүнд шилжүүлсэн", className: "st-transferred" };
  if (note.includes("гарсан") || (end && end <= new Date())) return { label: "Гарсан", className: "st-done" };
  if (!row.clock_in) return { label: "Ирсэн", className: "st-pending" };
  return { label: "Ээлжтэй", className: "st-confirmed" };
}

function renderAttendanceStaffChecks() {
  const host = $("attStaffChecks");
  if (!host) return;
  const selected = new Set([...host.querySelectorAll("input:checked")].map((input) => input.value));
  host.innerHTML = "";
  cache.staff.filter((staff) => staff.active).forEach((staff) => {
    const label = document.createElement("label");
    label.className = "staff-check";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.value = String(staff.id);
    input.checked = selected.has(input.value);
    input.addEventListener("change", updateAttendanceSelectionNote);
    const name = document.createElement("span");
    name.textContent = staff.name;
    label.append(input, name);
    host.appendChild(label);
  });
  updateAttendanceSelectionNote();
}

function updateAttendanceSelectionNote() {
  const count = $("attStaffChecks")?.querySelectorAll("input:checked").length || 0;
  if ($("attSelectionNote")) $("attSelectionNote").textContent = count ? `${count} ажилтан сонгосон` : "Ажилтан сонгоогүй";
}

function toggleAllAttendanceStaff() {
  const checks = [...$("attStaffChecks").querySelectorAll("input")];
  const shouldCheck = checks.some((input) => !input.checked);
  checks.forEach((input) => (input.checked = shouldCheck));
  updateAttendanceSelectionNote();
}

async function markSelectedStaffLeft() {
  if (!isAdminUser()) return alert("Зөвхөн админ ажилтны төлөв өөрчлөх эрхтэй.");
  const ids = [...$("attStaffChecks").querySelectorAll("input:checked")].map((input) => Number(input.value));
  if (!ids.length) return alert("Гарсан ажилтнаас сонгоно уу.");
  const today = selectedAttendanceDate || localDateKey(new Date());
  const rows = ids.map((id) => {
    const staff = cache.staff.find((item) => Number(item.id) === id);
    return { work_date: today, staff_id: id, staff_name: staff.name, status: "left", note: "Өнөөдөр гарсан", reported_by: me.id };
  });
  const button = $("attMarkLeft");
  button.disabled = true;
  const { data, error } = await sb.from("daily_staff_status").upsert(rows, { onConflict: "work_date,staff_id" }).select();
  button.disabled = false;
  if (error) return alert("Төлөв хадгалж чадсангүй: " + error.message);
  (data || []).forEach((row) => {
    const current = cache.dailyStatus.find((item) => item.work_date === row.work_date && Number(item.staff_id) === Number(row.staff_id));
    if (current) Object.assign(current, row); else cache.dailyStatus.unshift(row);
  });
  $("attStaffChecks").querySelectorAll("input:checked").forEach((input) => (input.checked = false));
  renderAttendance();
}

function syncAttendanceFilters() {
  const rows = allAttendanceRows();
  const yearSelect = $("attYear");
  if (yearSelect) {
    const yearValue = attendanceYear;
    const years = [...new Set(rows.map((row) => String(row.work_date || "").slice(0, 4)).filter((year) => /^\d{4}$/.test(year)))].sort((a, b) => Number(b) - Number(a));
    yearSelect.innerHTML = '<option value="all">Бүх хугацаа</option>';
    years.forEach((year) => yearSelect.appendChild(new Option(year + " он", year)));
    attendanceYear = years.includes(yearValue) || yearValue === "all" ? yearValue : "all";
    yearSelect.value = attendanceYear;
  }

  const staffFilter = $("attStaff");
  if (staffFilter) {
    const staffValue = attendanceStaff;
    staffFilter.innerHTML = '<option value="all">Бүх ажилтан</option>';
    cache.staff.forEach((staff) => staffFilter.appendChild(new Option(staff.name, String(staff.id))));
    attendanceStaff = [...staffFilter.options].some((option) => option.value === staffValue) ? staffValue : "all";
    staffFilter.value = attendanceStaff;
  }

  const formStaff = $("att_staff");
  const selected = formStaff.value;
  formStaff.innerHTML = '<option value="">Ажилтан сонгох</option>';
  cache.staff.filter((staff) => staff.active).forEach((staff) => formStaff.appendChild(new Option(staff.name, String(staff.id))));
  if ([...formStaff.options].some((option) => option.value === selected)) formStaff.value = selected;
}

function timeInputValue(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

function closeAttendanceForm() {
  attendanceEditing = null;
  show($("attForm"), false);
}

function nextWorkdayNumber(staffId) {
  const numbers = allAttendanceRows()
    .filter((row) => Number(row.staff_id) === Number(staffId))
    .map((row) => Number(row.workday_number || 0));
  return Math.max(0, ...numbers) + 1;
}

function openAttendanceForm(row = null) {
  if (!isAdminUser()) return;
  syncAttendanceFilters();
  attendanceEditing = row;
  $("attFormTitle").textContent = row ? "Ээлж, ирц засах" : "Ээлж, ирц нэмэх";
  $("att_staff").value = row?.staff_id ? String(row.staff_id) : "";
  $("att_date").value = row?.work_date || selectedAttendanceDate || localDateKey(new Date());
  $("att_day").value = row?.workday_number || "";
  $("att_in").value = timeInputValue(row?.clock_in) || "09:00";
  $("att_out").value = timeInputValue(row?.clock_out);
  $("att_note").value = row?.note || "";
  show($("attForm"));
  $("attForm").scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function attendanceTimestamp(date, time) {
  return time ? new Date(`${date}T${time}:00`).toISOString() : null;
}

async function saveAttendance() {
  if (!isAdminUser()) return alert("Зөвхөн админ ээлж, ирц засах эрхтэй.");
  const staff = cache.staff.find((item) => String(item.id) === $("att_staff").value);
  const workDate = $("att_date").value;
  const workdayNumber = Number($("att_day").value);
  const clockIn = attendanceTimestamp(workDate, $("att_in").value);
  const clockOut = attendanceTimestamp(workDate, $("att_out").value);
  if (!staff || !workDate || workdayNumber < 1 || !clockIn) return alert("Ажилтан, огноо, хэд дэх өдөр, ирсэн цагийг бөглөнө үү.");
  if (clockOut && new Date(clockOut) < new Date(clockIn)) return alert("Явсан цаг ирсэн цагаас өмнө байж болохгүй.");

  const duplicate = allAttendanceRows().find((row) => Number(row.staff_id) === Number(staff.id) && row.work_date === workDate && row.clock_in && new Date(row.clock_in)<(clockOut?new Date(clockOut):Infinity) && (!row.clock_out||new Date(row.clock_out)>new Date(clockIn)) && (!attendanceEditing || row.__table !== attendanceEditing.__table || Number(row.id) !== Number(attendanceEditing.id)));
  if (duplicate) return alert("Энэ ажилтны ирцийн цаг давхцаж байна. Ирсэн, гарсан цагаа шалгана уу.");

  const patch = {
    staff_id: staff.id,
    staff_name: staff.name,
    work_date: workDate,
    workday_number: workdayNumber,
    clock_in: clockIn,
    clock_out: clockOut,
    note: $("att_note").value.trim() || null,
  };
  const button = $("attSave"); button.disabled = true;
  let result;
  if (attendanceEditing) {
    result = await sb.from(attendanceEditing.__table).update(patch).eq("id", attendanceEditing.id).select().maybeSingle();
  } else {
    result = await sb.from("attendance").insert({ ...patch, user_id: null }).select().maybeSingle();
  }
  button.disabled = false;
  if (result.error) return alert("Ирц хадгалж чадсангүй: " + result.error.message);

  if (attendanceEditing) {
    const bucket = attendanceEditing.__table === "staff_workdays" ? cache.workdays : cache.attendance;
    const current = bucket.find((row) => Number(row.id) === Number(attendanceEditing.id));
    if (current) Object.assign(current, result.data || patch);
  } else if (result.data) {
    cache.attendance.unshift(result.data);
  }
  closeAttendanceForm();
  renderAttendance();
  renderOverview();
}

async function deleteAttendance(row) {
  if (!isAdminUser()) return alert("Зөвхөн админ ирц устгах эрхтэй.");
  if (!confirm(`${row.work_date} өдрийн ${row.staff_name} ажилтны ирцийг устгах уу? Энэ үйлдлийг буцаах боломжгүй.`)) return;
  const { error } = await sb.from(row.__table).delete().eq("id", row.id);
  if (error) return alert("Ирц устгаж чадсангүй: " + error.message);
  if (row.__table === "staff_workdays") cache.workdays = cache.workdays.filter((item) => Number(item.id) !== Number(row.id));
  else cache.attendance = cache.attendance.filter((item) => Number(item.id) !== Number(row.id));
  renderAttendance();
  renderOverview();
}

function wireInventory() {
  $("invAdd")?.addEventListener("click", () => show($("invForm")));
  $("invCancel")?.addEventListener("click", () => show($("invForm"), false));
  $("invSave")?.addEventListener("click", saveInventory);
}

async function saveInventory() {
  const patch = { name: $("i_name").value.trim(), category: $("i_category").value.trim() || null, unit: $("i_unit").value.trim() || "ш", quantity: Number($("i_qty").value) || 0, min_quantity: Number($("i_min").value) || 0, unit_cost: Number($("i_cost").value) || 0 };
  if (!patch.name) return alert("Материалын нэрийг оруулна уу.");
  const { data, error } = await sb.from("inventory_items").insert(patch).select().maybeSingle();
  if (error) return alert("Хадгалж чадсангүй: " + error.message);
  if (data) cache.inventory.push(data); show($("invForm"), false); renderInventory();
}

function renderInventory() {
  const body = $("invBody"); if (!body) return;
  const low = cache.inventory.filter((r) => Number(r.quantity) <= Number(r.min_quantity)).length;
  $("invSub").textContent = `${cache.inventory.length} нэр төрөл${low ? ` · ${low} нөхөх шаардлагатай` : ""}`;
  body.innerHTML = "";
  if (!cache.inventory.length) return void (body.innerHTML = '<tr><td colspan="6"><div class="empty">Материал бүртгэгдээгүй байна.</div></td></tr>');
  cache.inventory.forEach((row) => {
    const isLow = Number(row.quantity) <= Number(row.min_quantity); const tr = document.createElement("tr");
    [row.name, row.category || "—", `${row.quantity} ${row.unit}`, `${row.min_quantity} ${row.unit}`, money(row.unit_cost), isLow ? "Нөхөх" : "Хэвийн"].forEach((v, i) => tr.appendChild(cell(v, i === 0 ? "t-strong" : isLow && i === 5 ? "status-low" : ""))); body.appendChild(tr);
  });
}

async function saveLedger() {
  const btn = $("ledSave");
  if (btn.disabled) return;
  const v = (id) => Number($(id).value) || 0;
  const patch = {
    sale_date: $("f_date").value,
    customer_name: $("f_name").value.trim() || null,
    phone: $("f_phone").value.trim() || null,
    services: $("f_svc").value.trim() || null,
    note: $("f_note").value.trim() || null,
    is_internal: $("f_internal").checked,
    therapist: $("f_staff").value || null,
    staff_id: Number($("f_staff").selectedOptions[0]?.dataset.staffId) || null,
    therapist_amount: v("f_staffamt"),
    needs_review: false,
    source: ledEditing ? ledEditing.source : "manual",
  };
  PAYS.forEach(([k, , id]) => (patch[k] = v(id)));
  patch.is_internal = patch.is_internal || patch.internal_amount > 0;
  DEVICES.forEach(([k, , id]) => (patch[k] = v(id)));

  if (!patch.sale_date) return alert("Огноо оруулна уу.");
  const noPhoneWalkIn=paymentBooking&&!String(paymentBooking.phone||'').trim()&&paymentBooking.user_id==null&&paymentBooking.staff_id!=null&&paymentBooking.booking_kind==='standard';
  if (!patch.customer_name || (!patch.phone&&!noPhoneWalkIn)) return alert("Үйлчлүүлэгчийн нэр, утсыг оруулна уу.");

  if (paymentBooking) {
    if (patch.golomt+patch.khan+patch.cash+patch.invoice+patch.barter+patch.gift_card+patch.internal_amount<=0) return alert('Төлбөрийн хэлбэрээ сонгож дүнгээ оруулна уу.');
    { const left = checkoutRemaining(); if (!patch.internal_amount && left !== 0) return alert(left > 0 ? `Төлбөр ${money(left)} дутуу байна. Үлдэгдлийг аль нэг хэлбэрт оруулна уу.` : `Төлбөр нийт дүнгээс ${money(-left)} илүү байна.`); }
    btn.disabled=true;
    try {
      const ids=(paymentRows.length?paymentRows:paymentGroup(paymentBooking)).map(b=>b.id);
      const giftCard=giftCardChoices.find(card=>String(card.id)===$("f_gift_card")?.value);
      if(patch.gift_card>0&&giftCard&&patch.gift_card>giftCard.balance) throw new Error(`${giftCard.code} картын үлдэгдэл ${money(giftCard.balance)} байна.`);
      if(!isAdminUser()) delete patch.sale_date;
      const {data,error}=await sb.rpc('pay_bookings',{p_booking_ids:ids,p_sale:patch});
      if (error) throw error;
      applyCheckoutResult(data);
      if(patch.gift_card>0&&giftCard){
        const used=await sb.rpc('use_gift_card',{p:{request_id:crypto.randomUUID(),staff_id:patch.staff_id,card_id:giftCard.id,amount:patch.gift_card,used_on:bookingDateToday(),service:patch.services,note:`Захиалга · ${patch.customer_name}`}});
        if(used.error) alert(`Төлбөр бүртгэгдсэн боловч ${giftCard.code} картаас хасаж чадсангүй: ${used.error.message}. Gift card цэснээс гараар хасна уу.`);
        else window.dispatchEvent(new CustomEvent('cryo:gift-cards-changed'));
      }
      paymentBooking=null;paymentRows=[];ledEditing=null;setBookingCheckoutMode(false);$("ledForm").style.display='none';
      renderBookings();renderReports();refreshCustomers();switchView(isAdminUser()?'reports':'bookings');
    } catch(error) { alert('Төлбөр хадгалж чадсангүй: '+error.message); }
    finally { btn.disabled=false; }
    return;
  }
  if (!isAdminUser()) return alert('Борлуулалтыг захиалгын төлөлтөөс бүртгэнэ үү.');
  btn.disabled = true;
  if (normalizePhone(patch.phone).length === 8) await ensureCustomer(patch.customer_name, patch.phone).catch(() => {});
  const res = ledEditing
    ? await sb.from("sales").update(patch).eq("id", ledEditing.id).select().maybeSingle()
    : await sb.from("sales").insert(patch).select().maybeSingle();
  btn.disabled = false;

  if (res.error) return alert("Хадгалж чадсангүй: " + res.error.message);

  if (ledEditing) {
    Object.assign(ledEditing, res.data || patch);
  } else if (res.data) {
    cache.sales.unshift(res.data);
  }
  $("ledForm").style.display = "none";
  ledEditing = null;
  renderLedger();
  renderReports();
  refreshCustomers();
}

function renderLedger() {
  const body = $("ledBody");
  if (!body) return;

  /* month + staff pickers, built from the data itself */
  const months = [...new Set(cache.sales.map((r) => String(r.sale_date).slice(0, 7)))].sort().reverse();
  const mSel = $("ledMonth");
  if (mSel.options.length !== months.length + 1) {
    mSel.innerHTML = '<option value="all">Бүх сар</option>';
    months.forEach((m) => {
      const o = document.createElement("option");
      o.value = m;
      o.textContent = m;
      mSel.appendChild(o);
    });
    mSel.value = ledMonth;
  }
  const staffNames = [...new Set(cache.sales.map((r) => r.therapist).filter(Boolean))].sort();
  const sSel = $("ledStaff");
  if (sSel.options.length !== staffNames.length + 1) {
    sSel.innerHTML = '<option value="all">Бүгд</option>';
    staffNames.forEach((n) => {
      const o = document.createElement("option");
      o.value = n;
      o.textContent = n;
      sSel.appendChild(o);
    });
    sSel.value = ledStaff;
  }

  const rows = ledRows();
  const total = rows.reduce((a, r) => a + rowTotal(r), 0);
  const review = rows.filter((r) => r.needs_review).length;

  const tiles = [
    ["Нийт орлого", "<small>₮</small>" + total.toLocaleString("en-US"), rows.length + " гүйлгээ"],
  ];
  PAYS.slice(0, 3).forEach(([k, label]) => {
    const v = rows.reduce((a, r) => a + (r[k] || 0), 0);
    tiles.push([label, "<small>₮</small>" + v.toLocaleString("en-US"),
      total ? Math.round((v / total) * 100) + "%" : "—"]);
  });
  $("ledKpis").innerHTML = tiles
    .map(
      ([l, v, n]) =>
        '<div class="kpi"><div class="kpi-label">' + l + '</div><div class="kpi-val">' + v +
        '</div><div class="kpi-note">' + n + "</div></div>",
    )
    .join("");
  $("ledSub").textContent =
    rows.length + " гүйлгээ" + (review ? " · " + review + " шалгах шаардлагатай" : "");

  body.innerHTML = "";
  if (!rows.length) {
    body.innerHTML = '<tr><td colspan="9"><div class="empty">Бүртгэл алга байна.</div></td></tr>';
    $("ledMore").textContent = "";
    return;
  }

  rows.slice(0, ledLimit).forEach((r) => {
    const tr = document.createElement("tr");
    if (r.needs_review) tr.className = "review";
    tr.appendChild(cell(r.sale_date, "t-mono"));

    const nm = document.createElement("td");
    nm.className = "t-strong";
    nm.textContent = r.customer_name || (r.needs_review ? "⚠ нэргүй" : "—");
    tr.appendChild(nm);

    const sv = document.createElement("td");
    sv.style.cssText = "max-width:220px;white-space:normal;line-height:1.5";
    sv.textContent = r.services || "—";
    tr.appendChild(sv);

    const dv = document.createElement("td");
    const chips = document.createElement("div");
    chips.className = "dev-chips";
    DEVICES.forEach(([k, label]) => {
      if (!r[k]) return;
      const c = document.createElement("span");
      c.className = "dev-chip";
      c.textContent = label + (r[k] > 1 ? " ×" + r[k] : "");
      chips.appendChild(c);
    });
    dv.appendChild(chips);
    tr.appendChild(dv);

    tr.appendChild(cell(r.therapist || "—"));

    const pay = document.createElement("td");
    const pc = document.createElement("div");
    pc.className = "pay-chips";
    PAYS.forEach(([k, label]) => {
      if (!r[k]) return;
      const c = document.createElement("span");
      c.className = "pay-chip " + k;
      c.textContent = label;
      pc.appendChild(c);
    });
    pay.appendChild(pc);
    tr.appendChild(pay);

    tr.appendChild(cell(money(rowTotal(r)), "t-mono t-strong"));

    tr.appendChild(cell(r.note || "—", "record-note"));
    const act = document.createElement("td");
    act.style.cssText = "display:flex;gap:7px;flex-wrap:wrap";
    if (isAdminUser() || r.created_by === me?.id) {
      const ed = document.createElement("button");
      ed.className = "btn-sm ghost";
      ed.textContent = "Засах";
      ed.addEventListener("click", () => openLedForm(r));
      act.appendChild(ed);
    }
    if (isAdminUser()) {
      const remove = document.createElement("button");
      remove.className = "btn-sm danger";
      remove.textContent = "Устгах";
      remove.addEventListener("click", () => archiveSale(r));
      act.appendChild(remove);
    } else if (isSharedStaffAccount() || r.created_by === me?.id || cache.staff.some((staff) => Number(staff.id) === Number(r.staff_id) && staff.user_id === me?.id)) {
      const request = pendingDeletionFor(r.id);
      const remove = document.createElement("button");
      remove.className = "btn-sm ghost";
      remove.textContent = request ? "Хүсэлт хүлээгдэж байна" : "Устгах хүсэлт";
      remove.disabled = !!request;
      if (!request) remove.addEventListener("click", () => requestSaleDeletion(r));
      act.appendChild(remove);
    }
    tr.appendChild(act);

    body.appendChild(tr);
  });

  if (rows.length > ledLimit) {
    $("ledMore").innerHTML = "";
    const b = document.createElement("button");
    b.className = "btn-sm ghost";
    b.textContent = "Цааш үзэх (" + (rows.length - ledLimit) + ")";
    b.addEventListener("click", () => {
      ledLimit += 200;
      renderLedger();
    });
    $("ledMore").appendChild(b);
  } else {
    $("ledMore").textContent = rows.length + " мөр";
  }
}

function exportLedgerCsv() {
  const rows = ledRows();
  const head = [
    "Огноо", "Үйлчлүүлэгч", "Үйлчилгээ", "Голомт", "Хаан", "Бэлэн", "Нэхэмжлэх",
    "Barter", "Буцаалт", "Нийт", "Cabin", "OxyPro", "LedPro", "XCryo", "Zerobody",
    "Normatec", "Oxygen", "Ажилтан", "Ажилтны дүн", "Gift card", "Дотоод", "Тэмдэглэл",
  ];
  const q = (v) => '"' + String(v ?? "").replace(/"/g, '""') + '"';
  const lines = [head.map(q).join(",")];
  rows.forEach((r) => {
    lines.push(
      [
        r.sale_date, r.customer_name, r.services, r.golomt, r.khan, r.cash, r.invoice,
        r.barter, r.refund, rowTotal(r), r.cryo_cabin, r.oxy_pro, r.led_pro, r.x_cryo,
        r.zerobody, r.normatec, r.oxygen, r.therapist, r.therapist_amount, r.gift_card,
        r.is_internal ? "тийм" : "", r.note,
      ].map(q).join(","),
    );
  });
  const blob = new Blob(["\uFEFF" + lines.join("\r\n")], { type: "text/csv;charset=utf-8;" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "cryo-borluulalt-" + (ledMonth === "all" ? "bugd" : ledMonth) + ".csv";
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(a.href);
    a.remove();
  }, 500);
}

/* ══════════════════════════════════════════════════════════════
   EXPENSES
   ══════════════════════════════════════════════════════════════ */
let expEditing = null;

function wireExpenses() {
  if (!$("expBody")) return;
  $("expAdd").addEventListener("click", () => openExpForm(null));
  $("expCancel").addEventListener("click", () => {
    $("expForm").style.display = "none";
    expEditing = null;
  });
  $("expSave").addEventListener("click", saveExpense);
}

function openExpForm(row) {
  expEditing = row;
  $("e_date").value = row ? row.spend_date : new Date().toISOString().slice(0, 10);
  $("e_item").value = row ? row.item || "" : "";
  $("e_qty").value = row ? (row.qty ?? "") : "";
  $("e_amount").value = row ? row.amount || 0 : 0;
  $("e_paid").value = row ? row.paid_with || "" : "";
  $("expForm").style.display = "";
}

async function saveExpense() {
  const btn = $("expSave");
  const patch = {
    spend_date: $("e_date").value,
    item: $("e_item").value.trim(),
    qty: $("e_qty").value === "" ? null : Number($("e_qty").value),
    amount: Number($("e_amount").value) || 0,
    paid_with: $("e_paid").value.trim() || null,
  };
  if (!patch.spend_date || !patch.item) return alert("Огноо, зарлагын нэрийг оруулна уу.");

  btn.disabled = true;
  const res = expEditing
    ? await sb.from("expenses").update(patch).eq("id", expEditing.id).select().maybeSingle()
    : await sb.from("expenses").insert(patch).select().maybeSingle();
  btn.disabled = false;
  if (res.error) return alert("Хадгалж чадсангүй: " + res.error.message);

  if (expEditing) Object.assign(expEditing, res.data || patch);
  else if (res.data) cache.expenses.unshift(res.data);
  $("expForm").style.display = "none";
  expEditing = null;
  renderExpenses();
  renderReports();
}

function renderExpenses() {
  const body = $("expBody");
  if (!body) return;
  body.innerHTML = "";
  const total = cache.expenses.reduce((a, r) => a + (r.amount || 0), 0);
  $("expSub").textContent = cache.expenses.length + " бичилт · нийт " + money(total);

  if (!cache.expenses.length) {
    body.innerHTML = '<tr><td colspan="6"><div class="empty">Зардал алга байна.</div></td></tr>';
    return;
  }
  cache.expenses.forEach((r) => {
    const tr = document.createElement("tr");
    tr.appendChild(cell(r.spend_date, "t-mono"));
    tr.appendChild(cell(r.item, "t-strong"));
    tr.appendChild(cell(r.qty ?? "—", "t-mono"));
    tr.appendChild(cell(money(r.amount), "t-mono"));
    tr.appendChild(cell(r.paid_with || "—"));
    const act = document.createElement("td");
    const ed = document.createElement("button");
    ed.className = "btn-sm ghost";
    ed.textContent = "Засах";
    ed.addEventListener("click", () => openExpForm(r));
    act.appendChild(ed);
    tr.appendChild(act);
    body.appendChild(tr);
  });
}


/* ══════════════════════════════════════════════════════════════
   FILE IMPORT — drop an Excel / CSV / Word file, map it, load it

   Columns are matched by their heading, so a sheet laid out like the
   tracking workbook needs no configuration; anything unusual can be
   remapped by hand before the rows go in.
   ══════════════════════════════════════════════════════════════ */

/* our field ← headings that mean it */
const IMPORT_FIELDS = [
  ["sale_date",     "Огноо",             ["он сар өдөр", "он сар", "огноо", "date", "он"]],
  ["customer_name", "Үйлчлүүлэгч",       ["нэрс", "харилцагчийн нэр", "харилцагч", "нэр", "customer", "name"]],
  ["services",      "Үйлчилгээ",         ["үйлчилгээ", "service", "services"]],
  ["golomt",        "Голомт",            ["голомт", "golomt"]],
  ["khan",          "Хаан",              ["хаан", "khan", "khaan"]],
  ["cash",          "Бэлэн",             ["бэлэн", "cash", "бэлнээр"]],
  ["invoice",       "Нэхэмжлэх",         ["нэхэмжлэх", "invoice"]],
  ["barter",        "Barter",            ["barter", "бартер"]],
  ["refund",        "Буцаалт",           ["буцаалт", "refund", "буцаах"]],
  ["total_amount",  "Нийт дүн",          ["total income", "нийт төлбөр", "нийт дүн", "дүн", "төлбөр", "total", "amount"]],
  ["cryo_cabin",    "Cryo Cabin",        ["cryo cabin", "cryocabin", "cabin", "крио кабин"]],
  ["oxy_pro",       "Oxy Pro",           ["oxy pro", "oxypro"]],
  ["led_pro",       "Led Pro",           ["led pro", "ledpro"]],
  ["x_cryo",        "X°Cryo",            ["x cryo", "xcryo", "x°cryo"]],
  ["zerobody",      "Zerobody",          ["zerobody", "zero body"]],
  ["normatec",      "Normatec",          ["normatec"]],
  ["oxygen",        "Oxygen",            ["oxygen", "хүчилтөрөгч"]],
  ["therapist",     "Ажилтан",           ["ажилтан", "therapist", "эмч", "staff"]],
  ["gift_card",     "Gift card",         ["gift card", "giftcard", "бэлгийн карт"]],
  ["note",          "Тэмдэглэл",         ["тэмдэглэл", "notes", "note", "тайлбар"]],
];
const MONEY_FIELDS = ["golomt", "khan", "cash", "invoice", "barter", "refund", "gift_card"];
const COUNT_FIELDS = ["cryo_cabin", "oxy_pro", "led_pro", "x_cryo", "zerobody", "normatec", "oxygen"];

let imp = null; // { sheets, sheetIdx, headerRow, map, year }

/* ── loaders, fetched only when the panel is first used ── */
let XLSXlib = null;
async function loadXLSX() {
  if (!XLSXlib) XLSXlib = await import("https://cdn.jsdelivr.net/npm/xlsx@0.18.5/+esm");
  return XLSXlib;
}
let JSZiplib = null;
async function loadZip() {
  if (!JSZiplib) {
    const m = await import("https://cdn.jsdelivr.net/npm/jszip@3.10.1/+esm");
    JSZiplib = m.default || m;
  }
  return JSZiplib;
}

const impNorm = (v) => String(v || "").toLowerCase().replace(/\s+/g, " ").trim();

function impNum(v) {
  if (v == null) return 0;
  const match = String(v).replace(/,/g, "").match(/-?\d+(?:\.\d+)?/);
  const n = match ? Number(match[0]) : NaN;
  return isNaN(n) ? 0 : Math.round(n);
}

/* same calendar rules the workbook importer uses */
function impYmd(y, mo, d) {
  if (!(mo >= 1 && mo <= 12) || !(d >= 1 && d <= 31)) return null;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return y + "-" + String(mo).padStart(2, "0") + "-" + String(d).padStart(2, "0");
}
function impPair(a, b, year) {
  if (a > 12 && b <= 12) return impYmd(year, b, a); // a over 12 can only be a day
  return impYmd(year, a, b);
}
function impDate(v, year) {
  if (v == null || v === "") return null;
  if (v instanceof Date && !isNaN(v))
    return impYmd(v.getFullYear(), v.getMonth() + 1, v.getDate());
  const t = String(v).trim().replace(/[\/.]{2,}/g, "/");
  let m = t.match(/^(\d{4})[.\/-](\d{1,2})[.\/-](\d{1,2})$/);
  if (m) return impYmd(+m[1], +m[2], +m[3]);
  m = t.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/);
  if (m) return impPair(+m[1], +m[2], +m[3]);
  m = t.match(/^(\d{1,2})[\/.-](\d{1,2})$/);
  if (m) return impPair(+m[1], +m[2], year);
  return null;
}

/* ── wiring ── */
function wireImport() {
  if (!$("impPanel")) return;
  $("ledImport").addEventListener("click", () => {
    $("impPanel").style.display = "";
    $("ledForm").style.display = "none";
    $("impPanel").scrollIntoView({ behavior: "smooth", block: "nearest" });
  });
  const close = () => {
    $("impPanel").style.display = "none";
    $("impSetup").style.display = "none";
    $("impStatus").innerHTML = "";
    $("impFile").value = "";
    imp = null;
  };
  $("impClose").addEventListener("click", close);
  $("impCancel").addEventListener("click", close);

  const drop = $("impDrop");
  $("impFile").addEventListener("change", (e) => {
    if (e.target.files[0]) readImportFile(e.target.files[0]);
  });
  ["dragenter", "dragover"].forEach((ev) =>
    drop.addEventListener(ev, (e) => {
      e.preventDefault();
      drop.classList.add("over");
    }),
  );
  ["dragleave", "drop"].forEach((ev) =>
    drop.addEventListener(ev, (e) => {
      e.preventDefault();
      drop.classList.remove("over");
    }),
  );
  drop.addEventListener("drop", (e) => {
    const f = e.dataTransfer.files[0];
    if (f) readImportFile(f);
  });

  ["impSheet", "impHeader", "impYear", "impTotalTo"].forEach((id) =>
    $(id).addEventListener("change", () => {
      if (id === "impSheet") imp.headerRow = null;
      renderImportSetup();
    }),
  );
  $("impRun").addEventListener("click", runImport);
}

function impSay(kind, html) {
  $("impStatus").innerHTML = '<div class="notice ' + kind + '">' + html + "</div>";
}

/* ── read a file into { name, rows[][], formulaRows:Set } per sheet ── */
async function readImportFile(file) {
  impSay("warn", "Уншиж байна…");
  try {
    const buf = await file.arrayBuffer();
    const ext = (file.name.split(".").pop() || "").toLowerCase();
    let sheets;

    if (ext === "docx") {
      sheets = await readDocxTables(buf);
      if (!sheets.length) {
        impSay("err", "Word файлаас хүснэгт олдсонгүй. Өгөгдөл хүснэгт хэлбэртэй байх шаардлагатай.");
        return;
      }
    } else {
      const XLSX = await loadXLSX();
      const wb = XLSX.read(new Uint8Array(buf), { type: "array", cellDates: true, cellFormula: true });
      sheets = wb.SheetNames.map((n) => {
        const ws = wb.Sheets[n];
        const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: null, raw: false });
        /* a SUM in a row means a subtotal, not a sale */
        const formulaRows = new Set();
        Object.keys(ws).forEach((addr) => {
          if (addr[0] === "!") return;
          if (ws[addr] && ws[addr].f) formulaRows.add(XLSX.utils.decode_cell(addr).r);
        });
        return { name: n, rows, formulaRows };
      });
    }

    sheets = sheets.filter((sh) => sh.rows.some((r) => r && r.some((c) => c != null && String(c).trim() !== "")));
    if (!sheets.length) {
      impSay("err", "Файл хоосон байна.");
      return;
    }

    imp = { sheets, sheetIdx: 0, headerRow: null, map: {}, fileName: file.name };
    $("impYear").value = new Date().getFullYear();

    const sel = $("impSheet");
    sel.innerHTML = "";
    sheets.forEach((sh, i) => {
      const o = document.createElement("option");
      o.value = i;
      o.textContent = sh.name;
      sel.appendChild(o);
    });

    impSay("ok", "<b>" + file.name + "</b> уншигдлаа · " + sheets.length + " хуудас");
    $("impSetup").style.display = "";
    renderImportSetup();
  } catch (e) {
    impSay("err", "Уншиж чадсангүй: " + (e.message || e));
  }
}

/* Word tables: docx is a zip, the tables live in word/document.xml */
async function readDocxTables(buf) {
  const JSZip = await loadZip();
  const zip = await JSZip.loadAsync(buf);
  const f = zip.file("word/document.xml");
  if (!f) return [];
  const xml = await f.async("string");
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  const tables = [...doc.getElementsByTagName("w:tbl")];
  return tables.map((tbl, i) => {
    const rows = [...tbl.getElementsByTagName("w:tr")].map((tr) =>
      [...tr.getElementsByTagName("w:tc")].map((tc) =>
        [...tc.getElementsByTagName("w:t")].map((t) => t.textContent).join("").trim() || null,
      ),
    );
    return { name: "Хүснэгт " + (i + 1), rows, formulaRows: new Set() };
  });
}

/* ── guess the header row and the column mapping ── */
function guessHeaderRow(rows) {
  let best = 0,
    bestScore = -1;
  rows.slice(0, 15).forEach((r, i) => {
    if (!r) return;
    let score = 0;
    r.forEach((c) => {
      const v = impNorm(c);
      if (!v) return;
      IMPORT_FIELDS.forEach(([, , aliases]) => {
        if (aliases.some((a) => v === a || v.includes(a))) score++;
      });
    });
    if (score > bestScore) {
      bestScore = score;
      best = i;
    }
  });
  return bestScore > 0 ? best : 0;
}

function guessMap(header) {
  const map = {};
  const taken = new Set();
  IMPORT_FIELDS.forEach(([field, , aliases]) => {
    let hit = -1;
    header.forEach((c, i) => {
      if (hit >= 0 || taken.has(i)) return;
      const v = impNorm(c);
      if (!v) return;
      if (aliases.some((a) => v === a)) hit = i;
    });
    if (hit < 0)
      header.forEach((c, i) => {
        if (hit >= 0 || taken.has(i)) return;
        const v = impNorm(c);
        if (!v) return;
        if (aliases.some((a) => v.includes(a))) hit = i;
      });
    if (hit >= 0) {
      map[field] = hit;
      taken.add(hit);
    }
  });
  return map;
}

function renderImportSetup() {
  if (!imp) return;
  imp.sheetIdx = +$("impSheet").value || 0;
  const sh = imp.sheets[imp.sheetIdx];

  const hSel = $("impHeader");
  if (imp.headerRow == null) {
    imp.headerRow = guessHeaderRow(sh.rows);
    hSel.innerHTML = "";
    sh.rows.slice(0, 15).forEach((r, i) => {
      const o = document.createElement("option");
      o.value = i;
      o.textContent =
        "Мөр " + (i + 1) + ": " + (r || []).filter(Boolean).slice(0, 4).join(" · ").slice(0, 60);
      hSel.appendChild(o);
    });
    hSel.value = imp.headerRow;
    imp.map = guessMap(sh.rows[imp.headerRow] || []);
  } else {
    imp.headerRow = +hSel.value || 0;
    imp.map = guessMap(sh.rows[imp.headerRow] || []);
  }

  const header = sh.rows[imp.headerRow] || [];

  /* mapping controls */
  const grid = $("impMap");
  grid.innerHTML = "";
  IMPORT_FIELDS.forEach(([field, label]) => {
    const wrap = document.createElement("div");
    wrap.className = "map-row";
    const l = document.createElement("label");
    l.textContent = label;
    const sel = document.createElement("select");
    sel.className = "ctl sm";
    const none = document.createElement("option");
    none.value = "";
    none.textContent = "—";
    sel.appendChild(none);
    header.forEach((c, i) => {
      const o = document.createElement("option");
      o.value = i;
      o.textContent = (String(c || "").trim() || "Багана " + (i + 1)).slice(0, 34);
      if (imp.map[field] === i) o.selected = true;
      sel.appendChild(o);
    });
    sel.addEventListener("change", () => {
      if (sel.value === "") delete imp.map[field];
      else imp.map[field] = +sel.value;
      renderImportPreview();
    });
    if (imp.map[field] != null) wrap.classList.add("matched");
    wrap.append(l, sel);
    grid.appendChild(wrap);
  });

  renderImportPreview();
}

/* ── turn the sheet into sales rows using the current mapping ── */
function buildImportRows() {
  const sh = imp.sheets[imp.sheetIdx];
  const year = +$("impYear").value || new Date().getFullYear();
  const totalTo = $("impTotalTo").value;
  const get = (r, f) => (imp.map[f] == null ? null : r[imp.map[f]]);

  const out = [];
  let skippedSubtotal = 0,
    skippedEmpty = 0,
    lastDate = null;

  sh.rows.forEach((r, i) => {
    if (i <= imp.headerRow || !r) return;

    const d = impDate(get(r, "sale_date"), year);
    if (d) lastDate = d;

    const name = String(get(r, "customer_name") || "").trim();
    if (/^Нэрс$/i.test(name) || /^Total:$/i.test(name)) return;
    const row = {
      sale_date: lastDate,
      customer_name: name || null,
      services: String(get(r, "services") || "").trim() || null,
      note: String(get(r, "note") || "").trim() || null,
      therapist: String(get(r, "therapist") || "").trim() || null,
      golomt: 0, khan: 0, cash: 0, invoice: 0, barter: 0, refund: 0, gift_card: 0,
      cryo_cabin: 0, oxy_pro: 0, led_pro: 0, x_cryo: 0, zerobody: 0, normatec: 0, oxygen: 0,
      therapist_amount: 0,
      needs_review: !name,
      source: "import",
    };
    MONEY_FIELDS.forEach((f) => {
      if (imp.map[f] != null) row[f] = impNum(r[imp.map[f]]);
    });
    COUNT_FIELDS.forEach((f) => {
      if (imp.map[f] != null) row[f] = Math.max(0, Math.min(99, impNum(r[imp.map[f]])));
    });
    /* a single total column goes to whichever method they picked */
    if (imp.map.total_amount != null) {
      const t = impNum(r[imp.map.total_amount]);
      const split = MONEY_FIELDS.some((f) => f !== "gift_card" && row[f]);
      if (t && !split) row[totalTo] = t;
    }

    const money = row.golomt + row.khan + row.cash + row.invoice + row.barter - row.refund;
    const devices = COUNT_FIELDS.reduce((a, f) => a + row[f], 0);

    if (!row.sale_date) return void skippedEmpty++;
    if (!name && !money && !devices) return void skippedEmpty++;
    if (sh.formulaRows.has(i)) return void skippedSubtotal++;

    row._total = money;
    out.push(row);
  });

  return { rows: out, skippedSubtotal, skippedEmpty };
}

function renderImportPreview() {
  if (!imp) return;
  const { rows, skippedSubtotal, skippedEmpty } = buildImportRows();

  const cols = ["sale_date", "customer_name", "services", "therapist"];
  const tbl = $("impPreview");
  tbl.innerHTML = "";
  const thead = document.createElement("thead");
  const htr = document.createElement("tr");
  ["Огноо", "Үйлчлүүлэгч", "Үйлчилгээ", "Ажилтан", "Төхөөрөмж", "Дүн"].forEach((h) => {
    const th = document.createElement("th");
    th.textContent = h;
    htr.appendChild(th);
  });
  thead.appendChild(htr);
  tbl.appendChild(thead);
  const tb = document.createElement("tbody");
  rows.slice(0, 6).forEach((r) => {
    const tr = document.createElement("tr");
    cols.forEach((c) => tr.appendChild(cell(r[c] || "—")));
    tr.appendChild(cell(COUNT_FIELDS.reduce((a, f) => a + r[f], 0) || "—", "t-mono"));
    tr.appendChild(cell(money(r._total), "t-mono t-strong"));
    tb.appendChild(tr);
  });
  if (!rows.length) {
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = 6;
    td.innerHTML = '<div class="empty">Тохирох мөр олдсонгүй. Толгой мөр, багануудаа шалгана уу.</div>';
    tr.appendChild(td);
    tb.appendChild(tr);
  }
  tbl.appendChild(tb);

  const total = rows.reduce((a, r) => a + r._total, 0);
  const flagged = rows.filter((r) => r.needs_review).length;
  $("impSummary").innerHTML =
    '<div class="notice ' + (rows.length ? "ok" : "warn") + '">' +
    "<b>" + rows.length + " мөр</b> · нийт " + money(total) +
    (skippedSubtotal ? " · " + skippedSubtotal + " дэд дүнгийн мөр алгасав" : "") +
    (skippedEmpty ? " · " + skippedEmpty + " хоосон мөр алгасав" : "") +
    (flagged ? " · " + flagged + " нэргүй (тэмдэглэгдэнэ)" : "") +
    "</div>";
  $("impRun").disabled = !rows.length;
}

async function runImport() {
  const btn = $("impRun");
  const { rows } = buildImportRows();
  if (!rows.length) return;
  if (!confirm(rows.length + " мөр нэмэх үү?")) return;

  btn.disabled = true;
  const clean = rows.map((r) => {
    const c = { ...r };
    delete c._total;
    const employee = cache.staff.find((staff) =>
      [staff.name, ...(staff.aliases || [])].some((name) => impNorm(name) === impNorm(c.therapist)),
    );
    c.staff_id = employee?.id || null;
    return c;
  });

  let done = 0;
  for (let i = 0; i < clean.length; i += 200) {
    const chunk = clean.slice(i, i + 200);
    const { data, error } = await sb.from("sales").insert(chunk).select();
    if (error) {
      btn.disabled = false;
      impSay("err", done + " мөр орсны дараа алдаа гарлаа: " + error.message);
      if (done) {
        await loadAll();
      }
      return;
    }
    done += chunk.length;
    if (data) cache.sales.unshift(...data);
    impSay("warn", done + " / " + clean.length + " мөр орлоо…");
  }

  btn.disabled = false;
  impSay("ok", "<b>" + done + " мөр амжилттай орлоо.</b>");
  renderLedger();
  renderReports();
  setTimeout(() => {
    $("impPanel").style.display = "none";
    $("impSetup").style.display = "none";
    $("impFile").value = "";
    imp = null;
  }, 1800);
}

/* ══════════════════════════════════════════════════════════════
   STAFF ASSISTANT — typed commands
   staff-assistant.js reads the line; this decides what to do with it.

   The rule for everything below: the assistant does what the screens
   do, the way the screens do it. Each action calls the same table or
   RPC as its form, applies the same checks first, and runs through the
   signed-in employee's own session — so it can do nothing they could
   not do by hand. Nothing is written until they press the confirm
   button on a card that says exactly what will be saved.
   ══════════════════════════════════════════════════════════════ */
let asstDraft = null;   // a booking being put together over several messages
let asstPending = null; // any other request still missing a piece; the next reply is added to it
/* Who the conversation is about. After «Болд багц», a line with no name —
   «одоо нэгээр орж байна», «төлбөр хаан» — is about Болд. It lapses after a
   while so a stale name is never picked up, and every card still shows the
   name before anything is saved. */
let asstLast = null;
const ASST_MEMORY_MS = 15 * 60 * 1000;
const asstRemember = (customer) => { if (customer?.full_name) asstLast = { customer, at: Date.now() }; };
const asstRecall = () => (asstLast && Date.now() - asstLast.at < ASST_MEMORY_MS ? asstLast.customer : null);
/* requests that are about one customer and can borrow the one in hand */
const ASST_ABOUT_CUSTOMER = new Set(["book", "package", "balance", "pay", "cancel", "confirm", "done", "delete", "move", "provider"]);

const asstServices = () => listedServices().filter((service) => service.active);
const asstDay = (row) => row.booked_date || String(row.starts_at || "").slice(0, 10);
const asstServiceOf = (row) => cache.services.find((item) => Number(item.id) === Number(row.service_id));
const asstSame = (a, b) => String(a || "").trim().toLocaleLowerCase("mn") === String(b || "").trim().toLocaleLowerCase("mn");
const asstCalendarRows = (service, except = null) => {
  const calendar = calendarOf(service);
  return cache.bookings.filter((row) => bookingCalendar(row) === calendar && row.status !== "cancelled" && row !== except);
};
const asstCtx = () => ({ services: asstServices(), customers: cache.customers, staff: cache.staff.filter((person) => person.active), today: bookingDateToday() });
const asstMethodsText = (parts) => parts.map(([method, amount]) => `${METHOD_LABEL[method] || method} ${money(amount)}`).join(" + ");

function asstScroll() {
  const log = $("asstLog");
  log.scrollTop = log.scrollHeight;
}

function asstUser(text) {
  const bubble = document.createElement("div");
  bubble.className = "asst-msg me";
  bubble.textContent = text;
  $("asstLog").appendChild(bubble);
  asstScroll();
}

/* One reply. Text is always set as text, never as HTML — names and notes
   come out of the database and must not be able to inject markup.
   card: [[label, value], …]   actions: [{ label, run, primary }] */
function asstSay(text, { tone = "", card = null, actions = [] } = {}) {
  /* a reply supersedes whatever the earlier buttons offered */
  $("asstLog").querySelectorAll(".asst-actions button").forEach((button) => { button.disabled = true; });
  const bubble = document.createElement("div");
  bubble.className = "asst-msg bot" + (tone ? " " + tone : "");
  const body = document.createElement("div");
  body.textContent = text;
  bubble.appendChild(body);
  if (card) {
    const box = document.createElement("div");
    box.className = "asst-card";
    card.filter(Boolean).forEach(([label, value]) => {
      const line = document.createElement("div");
      const small = document.createElement("span");
      small.textContent = label + " ";
      const strong = document.createElement("b");
      strong.textContent = value;
      line.append(small, strong);
      box.appendChild(line);
    });
    bubble.appendChild(box);
  }
  if (actions.length) {
    const row = document.createElement("div");
    row.className = "asst-actions";
    actions.forEach(({ label, run, primary }) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = primary ? "btn-sm primary" : "chip-btn";
      button.textContent = label;
      button.addEventListener("click", () => {
        row.querySelectorAll("button").forEach((b) => { b.disabled = true; });
        run();
      });
      row.appendChild(button);
    });
    bubble.appendChild(row);
  }
  $("asstLog").appendChild(bubble);
  asstScroll();
  return bubble;
}

const asstBad = (text, actions = []) => void asstSay(text, { tone: "bad", actions });
/* a button that types for the employee */
const asstType = (label, text = label) => ({ label, run: () => { asstUser(text); asstHandle(text); } });
/* a button that adds one word to the line being worked on */
const asstAdd = (line, label, word = label) => asstType(label, `${line} ${word}`);
const asstCancel = () => ({ label: "Болих", run: () => { asstDraft = null; asstPending = null; asstSay("За, болилоо."); } });

/* ask for the piece that is missing; a typed reply is added to the same line */
function asstAsk(line, text, actions = []) {
  asstPending = line;
  asstSay(text, { actions: [...actions, asstCancel()] });
}

/* the confirmation every write goes through */
function asstConfirm(question, card, label, work) {
  asstSay(question, {
    card,
    actions: [{
      label, primary: true,
      run: async () => {
        try { await work(); }
        catch (error) { asstBad("Хадгалж чадсангүй: " + (error?.message || error)); }
      },
    }, asstCancel()],
  });
}

/* whoever is recorded as having done it; staff must be identified, an admin need not be */
function asstEmployee() {
  const employee = bookingEmployee();
  if (!isAdminUser() && !employee) {
    asstBad("Бүртгэх ажилтны нэрээ зүүн талын цэснээс сонгоод дахин бичнэ үү.");
    return { ok: false, employee: null };
  }
  return { ok: true, employee };
}

function asstHelp(lead = "Би эдгээрийг хийж чадна:") {
  const body = HELP_GROUPS.map(([title, lines]) => `${title}\n${lines.map((line) => "• " + line).join("\n")}`).join("\n\n");
  asstSay(`${lead}\n\n${body}\n\nКирилл, латин аль нь ч болно. Хадгалахын өмнө заавал асууна. Зогсоохдоо «болих».`);
}

function asstCustomerLine(customer) {
  return `${customer.is_vip ? "★ VIP · " : ""}${customer.full_name} · ${customer.phone || "утас бүртгээгүй"}`;
}

function asstBookingLine(row) {
  return `${asstDay(row)} ${row.booked_time || String(row.starts_at || "").slice(11, 16)} · ${asstServiceOf(row)?.name || row.service || "—"} · ${row.customer_name || "—"}`;
}

function asstHandle(text) {
  const line = String(text || "").trim();
  if (!line) return;
  if (!me) return asstBad("Эхлээд нэвтэрнэ үү.");

  if (/^(болих|болъё|болио|цуцал|цуцлах|bolih|boliyo|tsutsal|cancel)$/i.test(line)) {
    asstDraft = null;
    asstPending = null;
    asstLast = null;
    return void asstSay("За, болилоо.");
  }

  const parsed = parseCommand(line, asstCtx());

  /* A reply to a question — "14:30", a phone number, a name — carries no
     request of its own: it fills in the booking already being put together. */
  if (asstDraft && !parsed.explicit) {
    const filled = parsed.date || parsed.time || parsed.service || parsed.phone || parsed.name;
    if (!filled && !parsed.problems.length) return asstBad("Ойлгосонгүй. Дутуу мэдээллээ бичнэ үү, эсвэл «болих» гэж бичнэ үү.");
    if (parsed.date) asstDraft.date = parsed.date;
    if (parsed.time) asstDraft.time = parsed.time;
    if (parsed.service) asstDraft.service = parsed.service;
    if (parsed.name || (parsed.phone && !asstDraft.name)) {
      if (parsed.name) asstDraft.name = parsed.name;
      asstDraft.customer = null;
      asstDraft.asTyped = false;
      asstDraft.customers = parsed.customers;
    }
    if (parsed.phone) {
      asstDraft.phone = parsed.phone;
      /* a number that is already on file names that customer */
      if (!parsed.name && parsed.customers.length === 1) { asstDraft.customer = parsed.customers[0]; asstDraft.customers = []; }
    }
    asstDraft.problems = parsed.problems;
    return void asstBook();
  }
  /* the same for every other request: the reply completes the line that asked for it */
  if (asstPending && !parsed.explicit) {
    const whole = `${asstPending} ${line}`;
    asstPending = null;
    return void asstHandle(whole);
  }
  asstPending = null;

  /* no name on the line: it is about whoever was last looked up */
  if (!parsed.name && !parsed.phone && (ASST_ABOUT_CUSTOMER.has(parsed.intent) || (parsed.intent === "gift" && parsed.sub !== "sell"))) {
    const known = asstRecall();
    if (known) { parsed.name = known.full_name; parsed.customers = [known]; }
  }

  if (parsed.intent === "book") {
    asstDraft = { date: parsed.date, time: parsed.time, service: parsed.service, name: parsed.name, phone: parsed.phone, customer: null, customers: parsed.customers, problems: parsed.problems, byPackage: parsed.byPackage };
    return void asstBook();
  }
  asstDraft = null;
  if (parsed.problems.length) return asstBad(parsed.problems.join("\n"));
  const handlers = {
    schedule: asstSchedule, free: asstFree, find: asstFind, balance: asstBalance,
    sales: (p) => asstAnswerIncome(asstSpan(p)), ask: asstAnswer, shift: (p) => asstAnswerShift(asstSpan(p), p),
    cancel: (p, l) => asstStatus(p, l, "cancelled"), confirm: (p, l) => asstStatus(p, l, "confirmed"), done: (p, l) => asstStatus(p, l, "done"),
    delete: asstDelete, move: asstMove, provider: asstProvider, pay: asstPay, income: asstIncome,
    clockin: () => asstClock(true), clockout: () => asstClock(false), customer: asstCustomer,
    gift: asstGift, package: asstPackage, team: asstTeam, open: asstOpenPage, help: () => asstHelp(),
  };
  const handler = handlers[parsed.intent];
  if (!handler) return void asstHelp("Ойлгосонгүй. Ингэж бичээд үзээрэй:");
  try { Promise.resolve(handler(parsed, line)).catch((error) => asstBad("Алдаа гарлаа: " + (error?.message || error))); }
  catch (error) { asstBad("Алдаа гарлаа: " + (error?.message || error)); }
}

/* ── booking: ask for whatever is missing, check the slot, then confirm ── */
function asstBook() {
  if (bookingsLoadState !== "ready") return asstBad("Захиалгын мэдээлэл бүрэн уншигдаагүй байна. Сул цагийг баталгаажуулах боломжгүй. Захиалгын хуудсаас дахин уншуулаад оролдоно уу.");
  const draft = asstDraft;
  const today = bookingDateToday();
  const cancel = asstCancel();

  if (draft.problems?.length) {
    const said = draft.problems.join("\n");
    draft.problems = [];
    draft.time = null;
    return asstBad(said + "\n\nЦагаа дахин бичнэ үү.", [cancel]);
  }

  /* who */
  if (!draft.customer && !draft.asTyped) {
    const pick = (customer) => ({ label: asstCustomerLine(customer), run: () => { asstUser(customer.full_name); draft.customer = customer; draft.customers = []; asstBook(); } });
    const asTyped = { label: `«${draft.name}» нэрээр бүртгэх`, run: () => { asstUser(draft.name); draft.asTyped = true; draft.customers = []; asstBook(); } };
    /* The number is on file under another name: most likely the name was
       mistyped, so say whose number it is. People do share a phone, so the
       name as typed stays on offer. */
    if (draft.phone && draft.name && draft.customers.length && !draft.customers.some((customer) => sameName(draft.name, customer.full_name))) {
      return void asstSay(`${draft.phone} дугаар дээр ${draft.customers.map((customer) => `«${customer.full_name}»`).join(", ")} бүртгэлтэй байна. Нэрийг буруу бичсэн үү?`, { actions: [...draft.customers.slice(0, 4).map(pick), asTyped, cancel] });
    }
    if (draft.customers.length === 1) draft.customer = draft.customers[0];
    else if (draft.customers.length > 1) {
      const shown = draft.customers.slice(0, 6);
      return void asstSay(
        `«${draft.name}» нэртэй ${draft.customers.length} үйлчлүүлэгч байна. Аль нь вэ?` +
          (draft.customers.length > shown.length ? "\n(Бусдыг харахын тулд нэрийг бүтнээр эсвэл утсыг бичнэ үү.)" : ""),
        { actions: [...shown.map((customer) => ({ label: asstCustomerLine(customer), run: () => { asstUser(customer.full_name); draft.customer = customer; draft.customers = []; asstBook(); } })), cancel] },
      );
    } else if (!draft.name) {
      return void asstSay("Хэний нэр дээр бүртгэх вэ? Нэр эсвэл утасны дугаарыг бичнэ үү.", { actions: [cancel] });
    } else {
      /* nobody by that name: offer the names it could be a slip of before booking it as typed */
      const similar = similarCustomers(draft.name, cache.customers, 5);
      if (similar.length) {
        return void asstSay(`«${draft.name}» жагсаалтад алга. Эдгээрийн аль нэг мөн үү?`, { actions: [...similar.map(pick), asTyped, cancel] });
      }
    }
  }
  /* A phone is not asked for: the table does not need one, and a walk-in
     should not wait on it. A name that is not on file is booked as typed. */
  if (draft.customer) asstRemember(draft.customer);
  const name = draft.customer?.full_name || draft.name;
  const digits = normalizePhone(draft.customer?.phone || draft.phone || "");
  const phone = digits.length === 8 ? digits : null;

  /* what */
  if (!draft.service) {
    const devices = asstServices().filter((service) => !service.parent_id);
    return void asstSay("Аль төхөөрөмж, үйлчилгээн дээр вэ?", { actions: [...devices.map((service) => asstType(service.name)), cancel] });
  }
  const service = draft.service;
  const duration = Number(service.duration_minutes) || 30;

  /* when — a day that was not said means today, and the card says so */
  if (!draft.date) { draft.date = today; draft.assumedDay = true; }
  if (!staffCanChange(draft.date)) {
    const said = `Ажилтан өнөөдрөөс эхлэн 30 хоногийн дотор цаг захиална. ${describeDay(draft.date, today)} боломжгүй.`;
    draft.date = null;
    return asstBad(said + "\n\nӨөр өдөр бичнэ үү.", [asstType("өнөөдөр"), asstType("маргааш"), cancel]);
  }
  /* No time said, for today: the customer is here now, so take the slot the
     clock is in — or the nearest free one — and let the card say so. Only
     another day with no time has to be asked about. */
  if (!draft.time && draft.date === today) {
    const now = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Ulaanbaatar", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date());
    const grid = asstSlot(service, today, null);
    const current = grid.every.filter((time) => time <= now).at(-1);
    if (current) {
      const minutes = (time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
      const free = grid.open.includes(current) ? current : [...grid.open].sort((a, b) => Math.abs(minutes(a) - minutes(current)) - Math.abs(minutes(b) - minutes(current)))[0];
      if (free) { draft.time = free; draft.assumedTime = free === current ? "now" : "nearest"; }
    }
  }
  const slot = asstSlot(service, draft.date, draft.time);
  if (!draft.time) {
    if (!slot.open.length) return asstBad(`${service.name} · ${describeDay(draft.date, today)} — сул цаг үлдээгүй. Өөр өдөр бичнэ үү.`, [cancel]);
    return void asstSay(`Хэдэн цагт вэ? ${service.name} · ${describeDay(draft.date, today)} — сул цагууд:`, { actions: [...slot.open.slice(0, 24).map((time) => asstType(time)), cancel] });
  }
  if (slot.problem) {
    draft.time = null;
    return asstBad(slot.problem, [...slot.nearest.map((time) => asstType(time)), cancel]);
  }

  const who = asstEmployee();
  if (!who.ok) return;

  const notes = [];
  if (draft.assumedTime === "now") notes.push("Цаг хэлээгүй тул одоогийн цагт авлаа.");
  else if (draft.assumedTime === "nearest") notes.push("Одоогийн цаг завгүй тул хамгийн ойрын сул цагт авлаа.");
  else if (draft.assumedDay) notes.push("Өдөр хэлээгүй тул өнөөдөр гэж авлаа.");
  if (!draft.assumedTime && slot.start < Date.now()) notes.push("Өнгөрсөн цаг — нөхөж бүртгэнэ.");
  if (!draft.customer) notes.push(phone ? "Шинэ үйлчлүүлэгчээр хадгалагдана." : "Жагсаалтад байхгүй нэр — бичсэнээр нь бүртгэнэ.");
  if (draft.byPackage) notes.push("Багцын эрхээр — төлбөр авахгүй.");
  asstSay("Ингэж бүртгэх үү?" + (notes.length ? "\n" + notes.join("\n") : ""), {
    card: [
      ["Үйлчлүүлэгч", phone ? `${name} · ${phone}` : `${name} · утасгүй`],
      ["Үйлчилгээ", `${service.name} · ${duration} мин`],
      ["Өдөр", describeDay(draft.date, today)],
      ["Цаг", draft.time],
    ],
    actions: [{ label: "Бүртгэх", primary: true, run: () => asstSaveBooking({ name, phone, service, day: draft.date, time: draft.time, known: !!draft.customer, kind: draft.byPackage ? "package" : "standard" }) }, cancel],
  });
}

/* Is this start time one the booking grid offers, and is it free?
   `except` is the booking being moved, which must not block its own new slot. */
function asstSlot(service, day, time, except = null) {
  const duration = Number(service.duration_minutes) || 30;
  const rows = asstCalendarRows(service, except);
  const options = { day, duration, bookings: rows, blockedMinutes: CryoSchedule.blockedMinutes };
  /* earlier hours of the day count as free: a visit is often written up after it happened */
  const open = freeTimes({ ...options, includePast: true });
  const every = freeTimes({ ...options, bookings: [], includePast: true });
  if (!time) return { open, every, nearest: [], problem: null };
  const start = Date.parse(`${day}T${time}:00+08:00`);
  const end = start + CryoSchedule.blockedMinutes(duration) * 60000;
  const distance = (t) => Math.abs(Date.parse(`${day}T${t}:00+08:00`) - start);
  const nearest = [...open].sort((a, b) => distance(a) - distance(b)).slice(0, 6).sort();
  let problem = null;
  if (!every.includes(time)) {
    problem = `${service.name} (${duration} мин) ${time}-д эхлэх боломжгүй — энэ үйлчилгээний цаг ${every[0]}-оос ${Math.max(30, CryoSchedule.blockedMinutes(duration))} минутын зайтай.\n\nОйролцоох сул цаг:`;
  } else {
    const taken = rows.find((row) => CryoSchedule.overlaps(start, end, Date.parse(row.starts_at), Date.parse(row.blocked_until || row.ends_at)));
    if (taken) problem = `${service.name} · ${day} ${time} завгүй байна — ${taken.booked_time || ""} ${taken.customer_name || ""}.` + (open.length ? "\n\nОйролцоох сул цаг:" : "\n\nЭнэ өдөр сул цаг үлдээгүй.");
  }
  return { open, every, nearest, problem, start };
}

/* the same insert the booking form makes, for one slot */
async function asstSaveBooking({ name, phone, service, day, time, kind }) {
  asstDraft = null;
  if (bookingsLoadState !== "ready") return asstBad("Захиалгын мэдээлэл бүрэн уншигдаагүй тул хадгалсангүй. Дахин уншуулаад оролдоно уу.");
  if (!staffCanChange(day)) return asstBad("Ажилтан өнөөдрөөс эхлэн 30 хоногийн дотор цаг захиална.");
  const who = asstEmployee();
  if (!who.ok) return;
  const currentSlot = asstSlot(service, day, time);
  if (currentSlot.problem) return asstBad("Цаг өөрчлөгдсөн тул захиалга хадгалагдаагүй. " + currentSlot.problem);
  const normalized = normalizePhone(phone);
  if (normalized.length !== 8 || name.trim().length > 160) return asstBad("Үйлчлүүлэгчийн нэр болон Монголын 8 оронтой утсыг шалгана уу.");
  try {
    const { data, error } = await sb.from("bookings").insert({
      ref: "STAFF-" + crypto.randomUUID(), booking_group: crypto.randomUUID(), customer_name: name, phone: normalized,
      team_id: null, service_id: service.id, starts_at: `${day}T${time}:00+08:00`,
      booking_kind: kind, status: "confirmed", amount: 0, deposit: 0,
      staff_id: who.employee?.id || null, user_id: null,
      note: `Ажилтнаар бүртгэсэн: ${who.employee?.name || me?.full_name || me?.email || ""}. (Туслахаар)`,
    }).select();
    if (error) throw error;
    const ids = new Set(data.map((row) => row.id));
    cache.bookings = [...data, ...cache.bookings.filter((row) => !ids.has(row.id))];
    renderBookings();
    renderOverview();
    const saved = `Цаг хадгалагдлаа: ${name} · ${service.name} · ${day} ${time}`;
    let verified;
    try { verified = await readStaffBookingCustomer(name, normalized); } catch { /* booking was already committed */ }
    if (!verified?.matches) {
      asstBad(saved + ". Харилцагчийн бүртгэл баталгаажаагүй. Үйлчлүүлэгчийн жагсаалтаас шалгана уу; дахин цаг захиалах хэрэггүй.");
      return;
    }
    cache.customers = [verified.data, ...cache.customers.filter(c => Number(c.id) !== Number(verified.data.id))];
    renderCustomers();
    asstSay(saved + ". Үйлчлүүлэгчийн бүртгэл баталгаажлаа.", { tone: "ok" });
  } catch (error) {
    asstBad(error.code === "23P01" ? "Энэ цагийг яг одоо өөр хүн авчихлаа. Захиалга хадгалагдаагүй — өөр цаг сонгоно уу." : "Хадгалж чадсангүй: " + error.message);
    const refreshed = await fetchAll(() => sb.from("bookings").select("*").order("id"));
    if (!refreshed.error) { cache.bookings = refreshed.data || []; renderBookings(); }
  }
}

/* ── finding the booking a line is about ── */
/* Every live booking of the person named. A booking can carry a name that is
   not in the customer list, so the booking's own name is matched as well. */
function asstRowsOf(parsed) {
  const names = parsed.customers.map((customer) => customer.full_name);
  return cache.bookings.filter((row) => {
    if (row.status === "cancelled") return false;
    if (names.some((name) => asstSame(name, row.customer_name))) return true;
    if (parsed.name) return matchesName(row.customer_name, parsed.name);
    return !!parsed.phone && normalizePhone(row.phone) === parsed.phone;
  }).sort((a, b) => String(a.starts_at || "").localeCompare(String(b.starts_at || "")));
}

/* Narrow to the day, time and service that were said. With no day said,
   today's bookings come first, then whatever is still ahead. */
function asstNarrow(rows, { day = null, time = null, service = null } = {}) {
  const today = bookingDateToday();
  let list = rows;
  if (day) list = list.filter((row) => asstDay(row) === day);
  else {
    const todays = list.filter((row) => asstDay(row) === today);
    list = todays.length ? todays : list.filter((row) => asstDay(row) > today);
  }
  if (time) list = list.filter((row) => (row.booked_time || String(row.starts_at || "").slice(11, 16)) === time);
  if (service) list = list.filter((row) => Number(row.service_id) === Number(service.id) || bookingCalendar(row) === calendarOf(service));
  return list;
}

/* settle on one booking — ask which when the line fits several */
function asstPick(parsed, line, rows, question, then) {
  if (!parsed.name && !parsed.phone) return asstAsk(line, "Хэний захиалга вэ? Нэр эсвэл утасны дугаарыг бичнэ үү.");
  if (!rows.length) {
    /* perhaps the name is a slip: offer the people who do have a live booking */
    const booked = [...new Set(cache.bookings.filter((row) => row.status !== "cancelled" && !row.team_id).map((row) => row.customer_name).filter(Boolean))];
    const similar = parsed.name && line.includes(parsed.name) ? similarNames(parsed.name, booked, 5) : [];
    return asstBad(`«${parsed.name || parsed.phone}» — тохирох захиалга олдсонгүй${parsed.date ? ` (${parsed.date})` : ""}.${similar.length ? " Эдгээрийн аль нэг мөн үү?" : ` «${parsed.name || parsed.phone} хайх» эсвэл «өнөөдрийн хуваарь» гэж шалгаарай.`}`,
      similar.map((name) => asstType(name, line.replace(parsed.name, name))));
  }
  /* keep hold of the person, so the next line can go on about them */
  const owner = (row) => asstRemember(cache.customers.find((customer) => asstSame(customer.full_name, row.customer_name) && (!row.phone || normalizePhone(customer.phone) === normalizePhone(row.phone))) || cache.customers.find((customer) => asstSame(customer.full_name, row.customer_name)));
  if (rows.length === 1) { owner(rows[0]); return then(rows[0]); }
  const shown = rows.slice(0, 8);
  asstSay(`${question}${rows.length > shown.length ? `\n(${rows.length}-аас эхний ${shown.length}; цаг эсвэл өдрөө нэмж бичвэл нарийсна.)` : ""}`, {
    actions: [...shown.map((row) => ({ label: asstBookingLine(row), run: () => { asstUser(asstBookingLine(row)); then(row); } })), asstCancel()],
  });
}

/* ── status: cancelled, confirmed, done ── */
function asstStatus(parsed, line, status) {
  const rows = asstNarrow(asstRowsOf(parsed), { day: parsed.date, time: parsed.time, service: parsed.service }).filter((row) => row.status !== status);
  asstPick(parsed, line, rows, "Аль захиалга вэ?", (booking) => {
    const who = asstEmployee();
    if (!who.ok) return;
    if(booking.booking_kind==='package'&&status==='done')return asstSay('Багцын эрхийг нэг удаа, зөв үйлчилгээнээс хасахын тулд өнөөдрийн захиалгын дуусгах хэсгийг ашиглана уу.',{actions:[{label:'Багцын үйлчилгээ дуусгах',primary:true,run:()=>{$('asstClose')?.click();openPackageCompletion(booking);}},asstCancel()]});
    const verb = { cancelled: "Цуцлах", confirmed: "Баталгаажуулах", done: "Биелсэн болгох" }[status];
    asstConfirm(`${verb} үү?`, [
      ["Захиалга", asstBookingLine(booking)],
      ["Төлөв", `${STATUS_MN[booking.status] || booking.status} → ${STATUS_MN[status]}`],
    ], verb, async () => {
      const { data, error } = await sb.rpc("set_booking_status", { p_booking_id: booking.id, p_status: status, p_staff_id: who.employee?.id || null });
      if (error) throw error;
      Object.assign(booking, data.booking);
      if (data.sale) window.dispatchEvent(new CustomEvent("cryo:sale-saved", { detail: data.sale }));
      renderOverview();
      renderBookings();
      asstSay(`${asstBookingLine(booking)} — ${STATUS_MN[status]}.`, { tone: "ok" });
    });
  });
}

/* ── delete ── */
function asstDelete(parsed, line) {
  const rows = asstNarrow(asstRowsOf(parsed), { day: parsed.date, time: parsed.time, service: parsed.service });
  asstPick(parsed, line, rows, "Аль захиалгыг устгах вэ?", (booking) => {
    if (!staffCanDelete(asstDay(booking))) return asstBad("Ажилтан зөвхөн өнөөдөр, маргаашийн захиалгыг устгана.");
    const paid = booking.payment_status === "paid";
    if (paid && !isAdminUser()) return asstBad("Төлбөр бүртгэгдсэн захиалгыг зөвхөн админ устгана.");
    asstConfirm("Энэ захиалгыг бүрмөсөн устгах уу? Буцаах боломжгүй." + (paid ? "\nТөлбөр нь бүртгэгдсэн: борлуулалтын бичлэг архивлагдаж, тайлангаас хасагдана." : ""), [
      ["Захиалга", asstBookingLine(booking)],
    ], "Устгах", async () => {
      const { data, error } = await sb.rpc("delete_booking", { p_booking_id: booking.id });
      if (error) throw error;
      cache.bookings = cache.bookings.filter((row) => Number(row.id) !== Number(booking.id));
      if (data?.sale_id) cache.sales = cache.sales.filter((sale) => Number(sale.id) !== Number(data.sale_id));
      renderBookings(); renderOverview(); renderReports(); renderLedger();
      asstSay(`Устгалаа: ${asstBookingLine(booking)}`, { tone: "ok" });
    });
  });
}

/* ── move: a new time, day or device for an existing booking ── */
function asstMove(parsed, line) {
  if (bookingsLoadState !== "ready") return asstBad("Захиалгын мэдээлэл бүрэн уншигдаагүй. Дахин уншуулаад оролдоно уу.");
  const all = asstRowsOf(parsed);
  /* Two of a kind are "from … to …". One of a kind is where the booking is
     now if the customer has one there, and where it should go if not. */
  let fromDay = parsed.dates.length > 1 ? parsed.dates[0] : null, toDay = parsed.dates.length ? parsed.dates.at(-1) : null;
  let fromTime = parsed.times.length > 1 ? parsed.times[0] : null, toTime = parsed.times.length ? parsed.times.at(-1) : null;
  let fromService = parsed.services.length > 1 ? parsed.services[0] : null, toService = parsed.services.length ? parsed.services.at(-1) : null;
  const timeOf = (row) => row.booked_time || String(row.starts_at || "").slice(11, 16);
  const onService = (row, service) => Number(row.service_id) === Number(service.id) || bookingCalendar(row) === calendarOf(service);
  if (parsed.dates.length === 1 && all.some((row) => asstDay(row) === toDay) && (toTime || toService)) { fromDay = toDay; toDay = null; }
  if (parsed.services.length === 1 && all.some((row) => onService(row, toService)) && (toTime || toDay)) { fromService = toService; toService = null; }
  if (parsed.times.length === 1 && all.some((row) => timeOf(row) === toTime) && (toDay || toService)) { fromTime = toTime; toTime = null; }

  const rows = asstNarrow(all, { day: fromDay, time: fromTime, service: fromService });
  asstPick(parsed, line, rows, "Аль захиалгыг өөрчлөх вэ?", (booking) => {
    if (booking.payment_status === "paid") return asstBad("Төлөгдсөн захиалгын төхөөрөмж, цагийг өөрчлөхгүй.");
    const current = asstServiceOf(booking);
    const service = toService || current;
    const day = toDay || asstDay(booking);
    if (!service) return asstBad("Энэ захиалгын үйлчилгээ олдсонгүй. Захиалга хуудаснаас засна уу.");
    if (!staffCanChange(asstDay(booking)) || !staffCanChange(day)) return asstBad("Ажилтан өнөөдрөөс эхлэн 30 хоногийн доторх захиалгыг тэр хугацаан дотор л өөрчилнө.");

    const phone = booking.phone || parsed.phone;
    if (!phone) return asstAsk(line, `${asstBookingLine(booking)}\n\nЭнэ захиалгад утас бүртгэгдээгүй. Захиалга засахад систем утас шаарддаг тул утасны дугаарыг нь бичнэ үү.`);
    const propose = (time) => {
      if (day === asstDay(booking) && time === timeOf(booking) && Number(service.id) === Number(booking.service_id)) {
        return asstAsk(line, `${asstBookingLine(booking)}\n\nЮуг өөрчлөх вэ? Шинэ цаг, өдөр эсвэл төхөөрөмжөө бичнэ үү.`);
      }
      const slot = asstSlot(service, day, time, booking);
      if (slot.problem) return asstBad(slot.problem, [...slot.nearest.map((t) => ({ label: t, run: () => { asstUser(t); propose(t); } })), asstCancel()]);
      asstConfirm("Ингэж өөрчлөх үү?", [
        ["Одоо", asstBookingLine(booking)],
        ["Шинэ", `${day} ${time} · ${service.name} · ${booking.customer_name}`],
      ], "Өөрчлөх", async () => {
        if (bookingsLoadState !== "ready" || !staffCanChange(asstDay(booking)) || !staffCanChange(day)) throw new Error("Захиалгын мэдээлэл эсвэл хугацаа өөрчлөгдсөн. Дахин шалгана уу.");
        const currentSlot = asstSlot(service, day, time, booking);
        if (currentSlot.problem) throw new Error(currentSlot.problem);
        const patch = { customer_name: booking.customer_name, phone, note: booking.note || null, service_id: service.id, starts_at: `${day}T${time}:00+08:00` };
        const { data, error } = await sb.rpc("edit_booking", { p_booking_id: booking.id, p_patch: patch });
        if (error) {
          if (error.code === "23P01" || /overlap|bookings_no_device_overlap/.test(error.message || "")) throw new Error("тухайн цаг өөр захиалгатай давхцаж байна.");
          throw error;
        }
        Object.assign(booking, data);
        renderBookings(); renderOverview();
        asstSay(`Өөрчиллөө: ${asstBookingLine(booking)}`, { tone: "ok" });
      });
    };
    propose(toTime || timeOf(booking));
  });
}

/* ── who performed the session ── */
function asstProvider(parsed, line) {
  const rows = asstNarrow(asstRowsOf(parsed), { day: parsed.date, time: parsed.time, service: parsed.service });
  asstPick(parsed, line, rows, "Аль захиалга вэ?", (booking) => {
    if(booking.booking_kind==='package')return asstSay('Багцын эрхийг давхар хасахгүйгээр үйлчилгээ дуусгах хэсгээс ажилтнаа бүртгэнэ үү.',{actions:[{label:'Багцын үйлчилгээ дуусгах',primary:true,run:()=>{$('asstClose')?.click();openPackageCompletion(booking);}},asstCancel()]});
    const save = (person) => asstConfirm("Үйлчилгээ үзүүлсэн ажилтныг бүртгэх үү?", [
      ["Захиалга", asstBookingLine(booking)],
      ["Ажилтан", person.name],
    ], "Бүртгэх", async () => {
      const { data, error } = await sb.rpc("record_booking_provider", { p_booking_id: booking.id, p_staff_id: Number(person.id) });
      if (error) throw error;
      Object.assign(booking, data);
      renderBookings(); renderOverview();
      asstSay(`${asstBookingLine(booking)} — ${person.name} үйлчилсэн.`, { tone: "ok" });
    });
    if (parsed.staff) return save(parsed.staff);
    asstSay("Аль ажилтан үйлчилсэн бэ?", { actions: [...cache.staff.filter((person) => person.active).map((person) => ({ label: person.name, run: () => { asstUser(person.name); save(person); } })), asstCancel()] });
  });
}

/* ── payment for a customer's bookings of the day ── */
async function asstGiftCards() {
  const [cards, uses] = await Promise.all([
    sb.from("gift_cards").select("id,code,recipient_name,recipient_phone,amount").is("archived_at", null),
    fetchAll(() => sb.from("gift_card_uses").select("card_id,amount").order("id")),
  ]);
  if (cards.error) throw cards.error;
  if (uses.error) throw uses.error;
  return (cards.data || []).map((card) => ({
    ...card,
    balance: Number(card.amount) - (uses.data || []).filter((use) => Number(use.card_id) === Number(card.id)).reduce((sum, use) => sum + Number(use.amount), 0),
  }));
}

const asstCardsOf = (cards, name, phone) => cards.filter((card) =>
  (name && (asstSame(card.code, name) || matchesName(card.recipient_name, name))) ||
  (phone && normalizePhone(card.recipient_phone) === normalizePhone(phone)));

function asstPay(parsed, line) {
  const rows = asstNarrow(asstRowsOf(parsed), { day: parsed.date, time: parsed.time, service: parsed.service });
  const unpaid = rows.filter((row) => row.payment_status !== "paid" && row.booking_kind !== "package");
  if (rows.length && !unpaid.length) return asstBad(`«${parsed.name || parsed.phone}» — төлөх захиалга үлдээгүй (төлөгдсөн эсвэл багцын эрхээр).`);
  /* same customer, same day: one checkout, the way the bookings list groups them */
  const groups = [];
  unpaid.forEach((row) => { if (!groups.some((group) => group.includes(row))) groups.push(paymentGroup(row)); });
  const firsts = groups.map((group) => group[0]).filter(Boolean);
  asstPick(parsed, line, firsts, "Аль өдрийн төлбөр вэ?", async (first) => {
    const group = groups.find((rows2) => rows2.includes(first)) || [first];
    const usage = bookingUsage(group, cache.services);
    const total = usage.total;
    if (!total) return asstBad("Төхөөрөмжийн үндсэн үнэ тохируулаагүй байна. «Үйлчилгээ, үнэ» хуудаснаас тохируулна уу.");
    const who = asstEmployee();
    if (!who.ok) return;

    if (!parsed.payments.length) {
      return asstAsk(line, `${first.customer_name} · ${usage.label}\nНийт ${money(total)}. Яаж төлсөн бэ?`, [
        asstAdd(line, "Хаан", "хаан"), asstAdd(line, "Голомт", "голомт"), asstAdd(line, "Бэлэн", "бэлэн"),
        asstAdd(line, "Нэхэмжлэх", "нэхэмжлэх"), asstAdd(line, "Barter", "barter"), asstAdd(line, "Gift card", "gift"), asstAdd(line, "Дотоод", "дотоод"),
      ]);
    }

    /* staff's own use: the price goes to internal sales, not to income */
    if (parsed.payments.some((payment) => payment.method === "internal")) {
      if (parsed.payments.length > 1) return asstBad("Дотоод хэрэглээг бусад төлбөрийн хэлбэртэй хольж болохгүй.");
      return asstConfirm("Дотоод ажилтны хэрэглээ гэж бүртгэх үү? Үнийн дүн дотоод борлуулалтад орно (орлогод нэмэгдэхгүй).", [
        ["Үйлчлүүлэгч", first.customer_name], ["Үйлчилгээ", usage.label], ["Дүн", money(total)],
      ], "Бүртгэх", async () => {
        const sale = { customer_name: first.customer_name, staff_id: who.employee?.id || null, internal_amount: total, is_internal: true, note: "Дотоод ажилтан" };
        if (isAdminUser() && first.booked_date) sale.sale_date = first.booked_date;
        const { data, error } = await sb.rpc("pay_bookings", { p_booking_ids: group.map((row) => row.id), p_sale: sale });
        if (error) throw error;
        applyCheckoutResult(data);
        renderBookings(); renderReports();
        asstSay(`${first.customer_name} · ${usage.label} — дотоод хэрэглээнд ${money(total)} бүртгэгдлээ.`, { tone: "ok" });
      });
    }

    /* amounts: one method left blank takes whatever the others do not cover */
    const blanks = parsed.payments.filter((payment) => payment.amount == null);
    const stated = parsed.payments.reduce((sum, payment) => sum + (payment.amount || 0), 0);
    if (blanks.length > 1) return asstBad(`Нийт ${money(total)}. Хэд хэдэн хэлбэрээр төлсөн бол тус бүрийн дүнг бичнэ үү: «… хаан 100000 бэлэн 49000».`);
    const split = new Map();
    parsed.payments.forEach((payment) => split.set(payment.method, (split.get(payment.method) || 0) + (payment.amount ?? (total - stated))));
    const paid = [...split.values()].reduce((sum, amount) => sum + amount, 0);
    if ([...split.values()].some((amount) => amount <= 0)) return asstBad(`Нийт ${money(total)} — бичсэн дүн үүнээс их байна.`);
    if (paid !== total) return asstBad(paid < total ? `Төлбөр ${money(total - paid)} дутуу байна (нийт ${money(total)}).` : `Төлбөр нийт дүнгээс ${money(paid - total)} илүү байна (нийт ${money(total)}).`);

    /* a gift card has to be the right card with enough on it; anything less clear goes to the form */
    let card = null;
    const giftAmount = split.get("gift_card") || 0;
    if (giftAmount) {
      const cards = asstCardsOf(await asstGiftCards(), first.customer_name, first.phone).filter((item) => item.balance > 0);
      if (cards.length !== 1 || cards[0].balance < giftAmount) {
        openBookingPayment(first, group, "gift");
        switchView("bookings");
        return void asstSay(cards.length
          ? "Gift card-ын үлдэгдэл хүрэхгүй эсвэл хэд хэдэн карт байна. Төлбөрийн маягтыг нээлээ — картаа сонгоод нэмэлт төлбөрөө оруулна уу."
          : `${first.customer_name}-н нэр, утсаар gift card олдсонгүй. Төлбөрийн маягтыг нээлээ — картаа хайж сонгоно уу.`);
      }
      card = cards[0];
    }

    const parts = [...split.entries()];
    asstConfirm("Төлбөрийг ингэж бүртгэх үү?", [
      ["Үйлчлүүлэгч", first.phone ? `${first.customer_name} · ${first.phone}` : first.customer_name],
      ["Үйлчилгээ", usage.label],
      ["Нийт", money(total)],
      ["Төлбөр", asstMethodsText(parts)],
      card ? ["Gift card", `${card.code} · үлдэгдэл ${money(card.balance)}`] : null,
    ], "Төлсөн", async () => {
      const patch = {
        customer_name: first.customer_name, phone: first.phone || null, services: usage.label, note: first.note || null,
        is_internal: false, therapist: who.employee?.name || null, staff_id: who.employee?.id || null,
        therapist_amount: 0, needs_review: false, source: "manual",
      };
      PAYS.forEach(([column]) => { patch[column] = split.get(column) || 0; });
      DEVICES.forEach(([column]) => { patch[column] = usage.counts[column] || 0; });
      /* staff record today's takings; an administrator back-filling records it on the visit day */
      if (isAdminUser()) patch.sale_date = first.booked_date || bookingDateToday();
      const { data, error } = await sb.rpc("pay_bookings", { p_booking_ids: group.map((row) => row.id), p_sale: patch });
      if (error) throw error;
      applyCheckoutResult(data);
      let cardNote = "";
      if (card) {
        const used = await sb.rpc("use_gift_card", { p: { request_id: crypto.randomUUID(), staff_id: patch.staff_id, card_id: card.id, amount: giftAmount, used_on: bookingDateToday(), service: patch.services, note: `Захиалга · ${patch.customer_name}` } });
        if (used.error) cardNote = `\nАнхаар: төлбөр бүртгэгдсэн боловч ${card.code} картаас хасаж чадсангүй (${used.error.message}). Gift card цэснээс гараар хасна уу.`;
        else window.dispatchEvent(new CustomEvent("cryo:gift-cards-changed"));
      }
      renderBookings(); renderReports(); refreshCustomers();
      asstSay(`Төлбөр бүртгэгдлээ: ${first.customer_name} · ${usage.label} · ${asstMethodsText(parts)}${cardNote}`, { tone: cardNote ? "bad" : "ok" });
    });
  });
}

/* ── extra income: oxygen balloon, invoice ── */
function asstIncome(parsed, line) {
  const who = asstEmployee();
  if (!who.ok) return;
  if (!parsed.incomeKind) return asstAsk(line, "Ямар орлого вэ?", [asstAdd(line, "Oxygen balloon", "balloon"), asstAdd(line, "Нэхэмжлэл", "нэхэмжлэл")]);
  if (!parsed.name) return asstAsk(line, "Хаанаас орсон бэ? Хүн эсвэл байгууллагын нэрийг бичнэ үү.");
  const payment = parsed.payments[0];
  const amount = payment?.amount ?? parsed.amounts[0];
  if (!amount) return asstAsk(line, "Хэдэн төгрөг вэ? Жишээ: 45000");
  if (!payment) return asstAsk(line, `${money(amount)} — төлбөрийн хэлбэр?`, [asstAdd(line, "Бэлэн", "бэлэн"), asstAdd(line, "Хаан", "хаан"), asstAdd(line, "Голомт", "голомт"), asstAdd(line, "Нэхэмжлэх", "нэхэмжлэх"), asstAdd(line, "Barter", "barter")]);
  if (!["cash", "khan", "golomt", "invoice", "barter"].includes(payment.method)) return asstBad("Нэмэлт орлогыг бэлэн, Хаан, Голомт, нэхэмжлэх эсвэл barter-аар бүртгэнэ.");
  const kind = parsed.incomeKind === "invoice" ? "Нэхэмжлэл" : "Oxygen balloon";
  const request = crypto.randomUUID();
  asstConfirm("Нэмэлт орлогыг бүртгэх үү?", [
    ["Төрөл", kind], ["Хаанаас", parsed.name], ["Дүн", money(amount)], ["Төлбөр", METHOD_LABEL[payment.method]],
  ], "Бүртгэх", async () => {
    const { data, error } = await sb.rpc("add_extra_income", { p: { request_id: request, staff_id: who.employee?.id || null, kind: parsed.incomeKind, source: parsed.name, amount, payment_method: payment.method, note: "" } });
    if (error) throw error;
    window.dispatchEvent(new CustomEvent("cryo:sale-saved", { detail: data.sale }));
    asstSay(`${kind} · ${parsed.name} · ${money(amount)} өнөөдрийн борлуулалтад бүртгэгдлээ.`, { tone: "ok" });
  });
}

/* ── the employee's own shift ── */
function asstClock(arriving) {
  const employee = bookingEmployee();
  if (!employee) return asstBad("Ирцээ бүртгэхийн тулд зүүн талын цэснээс өөрийн нэрийг сонгоно уу.");
  const today = localDateKey(new Date());
  const row = currentAttendanceSession(employee.id, today);
  const open = row && row.clock_in && !row.clock_out;
  const at = (iso) => new Date(iso).toLocaleTimeString("mn-MN", { hour: "2-digit", minute: "2-digit" });
  if (arriving) {
    if (open) return void asstSay(`${employee.name} — ${at(row.clock_in)}-д ирсэн гэж бүртгэгдсэн байна.`);
    return asstConfirm("Ирсэн цагийг одоо бүртгэх үү?", [["Ажилтан", employee.name], ["Өдөр", today]], "Ирсэн", async () => {
      const result = await sb.rpc("start_employee_attendance", { p_staff_id: employee.id });
      if (result.error) throw result.error;
      const saved = Array.isArray(result.data) ? result.data[0] : result.data;
      const current = cache.attendance.find((item) => Number(item.id) === Number(saved.id));
      if (current) Object.assign(current, saved); else cache.attendance.unshift(saved);
      asstSay(`${employee.name} — ирсэн цаг бүртгэгдлээ.`, { tone: "ok" });
      if (isSharedStaffAccount()) return setSharedStaffSelection("");
      renderAttendance();
    });
  }
  if (!open) return asstBad(`${employee.name} — өнөөдөр нээлттэй ирц алга. Эхлээд «ирлээ» гэж бүртгэнэ үү.`);
  asstConfirm("Гарсан цагийг одоо бүртгэх үү?", [["Ажилтан", employee.name], ["Ирсэн", at(row.clock_in)]], "Гарсан", async () => {
    const result = await sb.from("attendance").update({ clock_out: new Date().toISOString() }).eq("id", row.id).is("clock_out", null).not("clock_in", "is", null).select().maybeSingle();
    if (result.error) throw result.error;
    if (result.data) Object.assign(row, result.data);
    asstSay(`${employee.name} — гарсан цаг бүртгэгдлээ.`, { tone: "ok" });
    if (isSharedStaffAccount()) return setSharedStaffSelection("");
    renderAttendance();
  });
}

/* ── a new customer ── */
function asstCustomer(parsed, line) {
  if (!parsed.name) return asstAsk(line, "Үйлчлүүлэгчийн нэрийг бичнэ үү.");
  if (!parsed.phone) return asstAsk(line, `${parsed.name} — 8 оронтой утасны дугаарыг бичнэ үү.`);
  const known = cache.customers.find((customer) => normalizePhone(customer.phone) === parsed.phone);
  if (known) return void asstSay(`Энэ дугаар бүртгэлтэй байна: ${asstCustomerLine(known)}`);
  /* the same person may already be on file under another number */
  const alike = [...new Set(cache.customers.filter((customer) => sameName(parsed.name, customer.full_name)).concat(similarCustomers(parsed.name, cache.customers, 3)))].slice(0, 3);
  asstConfirm("Шинэ үйлчлүүлэгч бүртгэх үү?" + (alike.length ? "\nАнхаар: ойролцоо нэртэй хүн бүртгэлтэй байна." : ""), [["Нэр", parsed.name], ["Утас", parsed.phone], alike.length ? ["Бүртгэлтэй", alike.map(asstCustomerLine).join("; ")] : null], "Бүртгэх", async () => {
    const customer = await ensureCustomer(parsed.name, parsed.phone);
    asstSay(`Бүртгэлээ: ${asstCustomerLine(customer)}`, { tone: "ok" });
  });
}

/* ── the read-only requests ── */
function asstSchedule(parsed) {
  if (bookingsLoadState !== "ready") return asstBad("Захиалгын мэдээлэл бүрэн уншигдаагүй байна. Дахин уншуулаад оролдоно уу.");
  const today = bookingDateToday();
  const day = parsed.date || today;
  const calendar = parsed.service ? calendarOf(parsed.service) : null;
  const rows = cache.bookings
    .filter((row) => row.status !== "cancelled" && asstDay(row) === day && (!calendar || bookingCalendar(row) === calendar))
    .sort((a, b) => String(a.starts_at || "").localeCompare(String(b.starts_at || "")));
  const title = `${describeDay(day, today)}${parsed.service ? " · " + parsed.service.name : ""}`;
  if (!rows.length) return void asstSay(`${title}\n\nЗахиалга алга.`);
  const lines = rows.slice(0, 40).map((row) => {
    const paid = row.booking_kind === "package" ? " · багцаар" : row.payment_status === "paid" ? " · төлсөн" : "";
    return `${row.booked_time || String(row.starts_at || "").slice(11, 16)} · ${asstServiceOf(row)?.name || row.service || "—"} · ${row.customer_name || "—"}${row.status && row.status !== "confirmed" ? " · " + (STATUS_MN[row.status] || row.status) : ""}${paid}`;
  });
  asstSay(`${title} — ${rows.length} захиалга\n\n${lines.join("\n")}${rows.length > lines.length ? `\n… бусад ${rows.length - lines.length}` : ""}`);
}

function asstFree(parsed) {
  if (bookingsLoadState !== "ready") return asstBad("Захиалгын мэдээлэл бүрэн уншигдаагүй тул сул цаг баталгаажуулахгүй. Дахин уншуулаад оролдоно уу.");
  const today = bookingDateToday();
  const day = parsed.date || today;
  if (!staffCanChange(day)) return asstBad("Ажилтан өнөөдрөөс эхлэн 30 хоногийн дотор сул цагийг сонгож захиална.");
  if (!parsed.service) {
    const devices = asstServices().filter((service) => !service.parent_id);
    return void asstSay(`Аль төхөөрөмжийн сул цагийг харах вэ? (${describeDay(day, today)})`, { actions: devices.map((service) => asstType(service.name, `${service.name} ${day} сул цаг`)) });
  }
  const service = parsed.service;
  const open = asstSlot(service, day, null).open;
  if (!open.length) return void asstSay(`${service.name} · ${describeDay(day, today)}\n\nСул цаг үлдээгүй.`);
  /* pressing a time starts a booking for it */
  asstSay(`${service.name} · ${describeDay(day, today)} — ${open.length} сул цаг. Цаг дээр дарвал захиалга эхэлнэ:`, {
    actions: open.slice(0, 24).map((time) => asstType(time, `${service.name} ${day} ${time}`)),
  });
}

function asstFind(parsed) {
  const found = parsed.customers;
  const asked = parsed.name || parsed.phone;
  if (!found.length) {
    /* a name with a number that is not on file is one tap away from being a customer */
    const offer = parsed.name && parsed.phone ? [asstType("Шинээр бүртгэх", `шинэ үйлчлүүлэгч ${parsed.name} ${parsed.phone}`)] : [];
    const similar = parsed.name ? similarCustomers(parsed.name, cache.customers, 6) : [];
    return void asstSay(`«${asked}» — үйлчлүүлэгч олдсонгүй.${similar.length ? " Ойролцоо нэрс:" : ""}`, {
      actions: [...similar.map((customer) => asstType(asstCustomerLine(customer), customer.phone || customer.full_name)), ...offer],
    });
  }
  const shown = found.slice(0, 8);
  const one = shown.length === 1 ? shown[0] : null;
  if (one) asstRemember(one);
  const tag = one ? (one.phone || one.full_name) : "";
  /* looked up by number, but a different name was typed with it */
  const renamed = parsed.phone && parsed.name && !found.some((customer) => sameName(parsed.name, customer.full_name));
  asstSay(`${renamed ? `${parsed.phone} дугаар дээр «${parsed.name}» биш, ийм хүн бүртгэлтэй байна:` : `«${asked}» — ${found.length} үйлчлүүлэгч:`}\n\n${shown.map(asstCustomerLine).join("\n")}${found.length > shown.length ? `\n… бусад ${found.length - shown.length}` : ""}`, {
    actions: one ? [asstType("Багц харах", `${tag} багц`), asstType("Цаг захиалах", `${tag} захиал`)] : [],
  });
}

const asstContractsOf = (customer) => contractRows()
  .filter((row) => Number(row.customer_id) === Number(customer.id) || (!row.customer_id && asstSame(row.customer_label, customer.full_name)))
  .map((row) => ({ ...row, __state: packageStateOf(row) }))
  .sort((a, b) => (a.__state === "active" ? 0 : 1) - (b.__state === "active" ? 0 : 1) || String(b.__last).localeCompare(String(a.__last)));

/* the same rule the package screen uses to decide whether a contract can still be used */
function packageStateOf(row) {
  if (row.status === "completed") return "completed";
  if (row.status === "expired" || (row.expires_on && row.expires_on < bookingDateToday())) return "expired";
  if (row.__total != null && row.__used >= row.__total) return "completed";
  return row.status === "cancelled" ? "cancelled" : "active";
}

const asstContractLine = (row) => {
  const state = (CPK_STATUS[row.__state] || [row.__state])[0];
  const items = Array.isArray(row.service_units) ? row.service_units : [];
  if (items.length) {
    /* the package says what it holds, so say what is left of each device */
    const spent = (serviceId) => cache.redemptions.filter((visit) => Number(visit.contract_id) === Number(row.id) && Number(visit.service_id) === Number(serviceId)).reduce((sum, visit) => sum + (Number(visit.units) || 1), 0);
    const parts = items.map((item) => `${item.service_name} ${spent(item.service_id)}/${Number(item.units)}`);
    return `${row.__label} — ${parts.join(" · ")} · нийт ${row.__left ?? "?"} үлдсэн · ${state}`;
  }
  const count = row.__total == null ? `${row.__used} удаа ашигласан` : `${row.__used}/${row.__total} ашигласан · ${row.__left} үлдсэн`;
  return `${row.__label} — ${count} · ${state}`;
};

/* one customer out of a parsed line, or a question when it is not clear which */
function asstOneCustomer(parsed, line, then, ask = "Хэн бэ? Нэр эсвэл утасны дугаарыг бичнэ үү.") {
  const found = parsed.customers;
  if (!parsed.name && !parsed.phone) return asstAsk(line, ask);
  if (!found.length) {
    const similar = parsed.name ? similarCustomers(parsed.name, cache.customers, 5) : [];
    if (!similar.length) return asstBad(`«${parsed.name || parsed.phone}» — үйлчлүүлэгч олдсонгүй.`);
    return void asstSay(`«${parsed.name}» — үйлчлүүлэгч олдсонгүй. Эдгээрийн аль нэг мөн үү?`, {
      actions: [...similar.map((customer) => ({ label: asstCustomerLine(customer), run: () => { asstUser(customer.full_name); asstRemember(customer); then(customer); } })), asstCancel()],
    });
  }
  if (found.length === 1) { asstRemember(found[0]); return then(found[0]); }
  asstSay(`«${parsed.name}» нэртэй ${found.length} үйлчлүүлэгч байна. Аль нь вэ?`, {
    actions: [...found.slice(0, 6).map((customer) => ({ label: asstCustomerLine(customer), run: () => { asstUser(customer.full_name); asstRemember(customer); then(customer); } })), asstCancel()],
  });
}

function asstBalance(parsed, line) {
  asstOneCustomer(parsed, line, (customer) => {
    const contracts = asstContractsOf(customer);
    if (!contracts.length) return void asstSay(`${asstCustomerLine(customer)}\n\nБагц бүртгэгдээгүй.`);
    const usable = contracts.some((row) => row.__state === "active");
    asstSay(`${asstCustomerLine(customer)}\n\n${contracts.slice(0, 12).map(asstContractLine).join("\n")}${usable ? "\n\nОролт бүртгэх бол «орлоо» гэж бичнэ үү." : ""}`, {
      actions: usable ? [asstType("Оролт бүртгэх", "орлоо")] : [],
    });
  }, "Хэний багцыг харах вэ? Жишээ: «Болд багц»");
}

/* ── gift cards: look up, issue, deduct ── */
async function asstGift(parsed, line) {
  const today = bookingDateToday();
  if (parsed.sub === "sell") {
    const who = asstEmployee();
    if (!who.ok) return;
    if (!parsed.name) return asstAsk(line, "Gift card авах хүний нэрийг бичнэ үү.");
    const payment = parsed.payments[0];
    const amount = payment?.amount ?? parsed.amounts[0];
    if (!amount) return asstAsk(line, "Картын үнийн дүн? Жишээ: 200000");
    if (!payment) return asstAsk(line, `${money(amount)} — төлбөрийн хэлбэр?`, [asstAdd(line, "Хаан", "хаан"), asstAdd(line, "Голомт", "голомт"), asstAdd(line, "Бэлэн", "бэлэн"), asstAdd(line, "Нэхэмжлэх", "нэхэмжлэх"), asstAdd(line, "Barter", "barter")]);
    if (!["cash", "khan", "golomt", "invoice", "barter"].includes(payment.method)) return asstBad("Gift card-ыг бэлэн, Хаан, Голомт, нэхэмжлэх эсвэл barter-аар олгоно. Урамшууллын картыг Gift card хуудаснаас олгоно уу.");
    const request = crypto.randomUUID();
    return asstConfirm("Gift card олгох уу? Олгосон өдрөөр борлуулалтад орлого болно.", [
      ["Авах хүн", `${parsed.name}${parsed.phone ? " · " + parsed.phone : ""}`], ["Дүн", money(amount)], ["Төлбөр", METHOD_LABEL[payment.method]], ["Өдөр", today],
    ], "Олгох", async () => {
      const { data, error } = await sb.rpc("issue_gift_card", { p: {
        request_id: request, staff_id: who.employee?.id || null, issued_on: today, code: "", amount, payment_method: payment.method,
        buyer_name: "", buyer_phone: "", recipient_name: parsed.name, recipient_phone: parsed.phone || "", note: "",
      } });
      if (error) throw error;
      if (data.sale) window.dispatchEvent(new CustomEvent("cryo:sale-saved", { detail: data.sale }));
      window.dispatchEvent(new CustomEvent("cryo:gift-cards-changed"));
      asstSay(`${data.card.code} · ${data.card.recipient_name} · ${money(data.card.amount)} — gift card олгогдлоо.`, { tone: "ok" });
    });
  }

  if (!parsed.name && !parsed.phone) return asstAsk(line, "Аль карт вэ? Авсан хүний нэр, утас эсвэл картын дугаарыг бичнэ үү.");
  const cards = asstCardsOf(await asstGiftCards(), parsed.name, parsed.phone);
  if (!cards.length) return asstBad(`«${parsed.name || parsed.phone}» — gift card олдсонгүй.`);
  const cardLine = (card) => `${card.code} · ${card.recipient_name || "—"} · ${money(card.amount)} · үлдэгдэл ${money(card.balance)}`;

  if (parsed.sub !== "use") return void asstSay(`${cards.length} gift card:\n\n${cards.slice(0, 10).map(cardLine).join("\n")}`);

  const who = asstEmployee();
  if (!who.ok) return;
  const usable = cards.filter((card) => card.balance > 0);
  if (!usable.length) return asstBad(`${cards[0].recipient_name || parsed.name} — картын үлдэгдэл дууссан.`);
  const total = parsed.amounts[0] ?? parsed.payments.find((payment) => payment.amount != null)?.amount;
  if (!total) return asstAsk(line, "Үйлчилгээний үнэ хэд вэ? Жишээ: 149000");
  const deduct = (card) => {
    const amount = Math.min(total, card.balance), extra = total - amount;
    const method = parsed.payments[0]?.method;
    if (extra > 0 && !method) return asstAsk(line, `Картын үлдэгдэл ${money(card.balance)}. Нэмэлт төлбөр ${money(extra)}-ийг яаж төлсөн бэ?`, [asstAdd(line, "Хаан", "хаан"), asstAdd(line, "Голомт", "голомт"), asstAdd(line, "Бэлэн", "бэлэн")]);
    const service = parsed.services.map((item) => item.name).join(", ");
    const request = crypto.randomUUID();
    asstConfirm("Gift card-аас хасах уу?", [
      ["Карт", cardLine(card)], ["Хасах", money(amount)], extra > 0 ? ["Нэмэлт төлбөр", `${money(extra)} · ${METHOD_LABEL[method]}`] : null,
      service ? ["Үйлчилгээ", service] : null, ["Үлдэх", money(card.balance - amount)],
    ], "Хасах", async () => {
      const { data, error } = await sb.rpc("use_gift_card", { p: { request_id: request, staff_id: who.employee?.id || null, card_id: card.id, amount, extra_amount: extra, extra_method: extra ? method : null, used_on: today, service, note: "" } });
      if (error) throw error;
      if (data.sale) window.dispatchEvent(new CustomEvent("cryo:sale-saved", { detail: data.sale }));
      window.dispatchEvent(new CustomEvent("cryo:gift-cards-changed"));
      asstSay(`${card.code} — ${money(amount)} хасагдлаа. Үлдэгдэл ${money(card.balance - amount)}.${extra > 0 ? ` Нэмэлт ${money(extra)} борлуулалтад орлоо.` : ""}`, { tone: "ok" });
    });
  };
  if (usable.length === 1) return deduct(usable[0]);
  asstSay("Аль картаас хасах вэ?", { actions: [...usable.slice(0, 6).map((card) => ({ label: cardLine(card), run: () => { asstUser(card.code); deduct(card); } })), asstCancel()] });
}

/* ── packages: sell one, record a visit ── */
function asstPackage(parsed, line) {
  const today = bookingDateToday();
  const who = asstEmployee();
  if (!who.ok) return;

  if (parsed.sub === "use") {
    return asstOneCustomer(parsed, line, (customer) => {
      const active = asstContractsOf(customer).filter((row) => row.__state === "active");
      if (!active.length) return asstBad(`${customer.full_name} — идэвхтэй багц алга.`);
      if (!who.employee) return asstBad("Багцын оролтод бүртгэх ажилтны нэр хэрэгтэй. Зүүн талын цэснээс нэрээ сонгоно уу.");
      const units = parsed.count || 1;
      const record = (contract, chosen = null) => {
        const spentOn = (serviceId) => cache.redemptions.filter((row) => Number(row.contract_id) === Number(contract.id) && Number(row.service_id) === Number(serviceId)).reduce((sum, row) => sum + (Number(row.units) || 1), 0);
        /* what this package covers, where it says so */
        const covered = (contract.service_units || []).map((item) => ({ service: cache.services.find((service) => Number(service.id) === Number(item.service_id)), limit: Number(item.units), left: Number(item.units) - spentOn(item.service_id) })).filter((item) => item.service);
        let services = chosen || parsed.services;
        if (!services.length) {
          /* Nothing was named, so take it from the package: the one service it
             covers that still has sessions left, or — for an older package
             that lists none — the service its own name mentions. */
          const open = covered.filter((item) => item.left > 0);
          const fromName = covered.length ? [] : parseCommand(contract.__label, asstCtx()).services;
          if (open.length === 1) services = [open[0].service];
          else if (!covered.length && fromName.length === 1) services = fromName;
          else {
            const options = open.length ? open.map((item) => item.service) : asstServices().filter((service) => !service.parent_id);
            return void asstSay(`${contract.__label} — аль үйлчилгээнд орж байна вэ?`, {
              actions: [...options.slice(0, 12).map((service) => ({ label: service.name, run: () => { asstUser(service.name); record(contract, [service]); } })), asstCancel()],
            });
          }
        }
        /* the same limits the package screen applies */
        for (const service of services) {
          const item = covered.find((entry) => Number(entry.service.id) === Number(service.id));
          if (covered.length && !item) return asstBad(`${contract.__label} багцад ${service.name} ороогүй.`);
          if (item && units > item.left) return asstBad(`${service.name} — энэ багцад ${Math.max(0, item.left)} эрх үлдсэн байна.`);
        }
        const using = units * services.length;
        if (contract.__left != null && using > contract.__left) return asstBad(`Энэ багцад ${contract.__left} эрх үлдсэн байна.`);
        asstConfirm("Багцын оролтыг бүртгэх үү?", [
          ["Үйлчлүүлэгч", customer.full_name], ["Багц", asstContractLine(contract)],
          ["Орох", services.map((service) => service.name).join(", ") + (units > 1 ? ` × ${units}` : "")],
          contract.__left != null ? ["Үлдэх", `${contract.__left - using} эрх`] : null, ["Өдөр", today],
        ], "Бүртгэх", async () => {
          const { data, error } = await sb.from("package_redemptions").insert(services.map((service) => ({
            contract_id: contract.id, used_on: today, units, service_id: service.id, service_label: service.name, staff_id: who.employee.id, notes: null,
          }))).select();
          if (error) throw error;
          cache.redemptions.push(...(data || []));
          renderContracts();
          window.dispatchEvent(new Event("cryo:assistant-changed"));
          const left = contract.__left == null ? "" : ` Үлдсэн эрх: ${contract.__left - using}.`;
          asstSay(`${customer.full_name} · ${contract.__label} — ${services.map((service) => service.name).join(", ")}${units > 1 ? ` × ${units}` : ""} оролт бүртгэгдлээ.${left}`, { tone: "ok" });
        });
      };
      if (active.length === 1) return record(active[0]);
      asstSay("Аль багцаар орж байна вэ?", { actions: [...active.slice(0, 6).map((contract) => ({ label: asstContractLine(contract), run: () => { asstUser(contract.__label); record(contract); } })), asstCancel()] });
    }, "Хэний багцын оролт вэ? Нэр эсвэл утасны дугаарыг бичнэ үү.");
  }

  /* selling: the line holds two names — take the package out, the rest is the customer */
  const offered = cache.packages.filter((item) => item.active && !item.archived_at);
  const named = findNamed(parsed.name, offered);
  const customerName = named.rest.join(" ");
  const customers = findCustomers(customerName, parsed.phone, cache.customers);
  if (!named.item) {
    return asstAsk(line, "Аль багцыг зарах вэ?", offered.slice(0, 12).map((item) => asstAdd(line, `${item.name} · ${money(item.price)}`, item.name)));
  }
  const sold = named.item;
  asstOneCustomer({ ...parsed, name: customerName, customers }, line, (customer) => {
    if (!customer.phone) return asstBad("Үйлчлүүлэгчид хэсэгт утасны дугаарыг бүртгэнэ үү.");
    const payment = parsed.payments[0];
    if (!payment) return asstAsk(line, `${sold.name} · ${money(sold.price)} — төлбөрийн хэлбэр?`, [asstAdd(line, "Хаан", "хаан"), asstAdd(line, "Голомт", "голомт"), asstAdd(line, "Бэлэн", "бэлэн"), asstAdd(line, "Нэхэмжлэх", "нэхэмжлэх"), asstAdd(line, "Barter", "barter"), asstAdd(line, "Дотоод", "дотоод")]);
    if (payment.method === "gift_card") return asstBad("Багцыг gift card-аар зарахгүй.");
    const amount = payment.amount ?? Number(sold.price);
    if (!Number.isSafeInteger(amount) || amount < 0 || amount > Number(sold.price)) return asstBad(`Дүн багцын үнээс (${money(sold.price)}) хэтрэхгүй байх ёстой.`);
    const request = crypto.randomUUID();
    asstConfirm("Багцыг зарах уу?", [
      ["Үйлчлүүлэгч", asstCustomerLine(customer)], ["Багц", `${sold.name} · ${money(sold.price)}`],
      ["Энэ удаа", `${money(amount)} · ${METHOD_LABEL[payment.method]}`],
      amount < Number(sold.price) ? ["Үлдэгдэл", money(Number(sold.price) - amount)] : null, ["Өдөр", today],
    ], "Зарах", async () => {
      const { data, error } = await sb.rpc("package_checkout", { p: {
        action: "sell", request_id: request, customer_id: customer.id, package_id: sold.id, booking_id: null,
        package_name: "", items: [], base_price: 0, discount_percent: 0, sale_date: today,
        staff_id: who.employee?.id || null, payment_method: payment.method, amount, note: null,
      } });
      if (error) throw error;
      if (data.sale) window.dispatchEvent(new CustomEvent("cryo:sale-saved", { detail: data.sale }));
      if (data.contract) cache.contracts = [data.contract, ...cache.contracts.filter((row) => Number(row.id) !== Number(data.contract.id))];
      renderContracts();
      window.dispatchEvent(new Event("cryo:assistant-changed"));
      asstSay(`${customer.full_name} · ${sold.name} — багц бүртгэгдлээ. Энэ удаа ${money(amount)}, үлдэгдэл ${money(Number(sold.price) - amount)}.`, { tone: "ok" });
    });
  }, "Хэнд зарах вэ? Нэр эсвэл утасны дугаарыг бичнэ үү.");
}

/* ── sports teams: a member's visit, a new member ── */
async function asstTeam(parsed, line) {
  const who = asstEmployee();
  if (!who.ok) return;
  const [teams, members] = await Promise.all([
    sb.from("sports_teams").select("id,name,service_prices,archived_at").is("archived_at", null).order("name"),
    fetchAll(() => sb.from("sports_team_members").select("id,team_id,full_name").order("id")),
  ]);
  if (teams.error) throw teams.error;
  if (members.error) throw members.error;
  const named = findNamed(parsed.name, teams.data || []);
  if (!named.item) {
    return asstAsk(line, "Аль баг вэ?", (teams.data || []).slice(0, 12).map((team) => asstAdd(line, team.name)));
  }
  const team = named.item;
  const rest = named.rest.join(" ").trim();
  const done = () => window.dispatchEvent(new Event("cryo:assistant-changed"));

  if (parsed.sub === "member") {
    if (!rest) return asstAsk(line, `${team.name} багт нэмэх гишүүний нэрийг бичнэ үү.`);
    return asstConfirm("Багт гишүүн нэмэх үү?", [["Баг", team.name], ["Гишүүн", rest]], "Нэмэх", async () => {
      const result = await sb.rpc("add_sports_member", { p_team: team.id, p_name: rest });
      if (result.error) throw result.error;
      done();
      asstSay(`${rest} — ${team.name} багт нэмэгдлээ.`, { tone: "ok" });
    });
  }

  const roster = (members.data || []).filter((member) => Number(member.team_id) === Number(team.id));
  const exact = findNamed(rest, roster, (member) => member.full_name).item;
  const close = exact ? [exact] : rest ? roster.filter((member) => matchesName(member.full_name, rest)) : [];
  const visit = (member) => {
    if (!who.employee) return asstBad("Багийн оролтод бүртгэх ажилтны нэр хэрэгтэй. Зүүн талын цэснээс нэрээ сонгоно уу.");
    if (!parsed.services.length) return asstAsk(line, "Аль төхөөрөмж вэ? Жишээ: cc led", asstServices().filter((service) => !service.parent_id).map((service) => asstAdd(line, service.name)));
    const devices = parsed.services.map((service) => ({ service, price: team.service_prices?.[service.id] }));
    const unpriced = devices.filter((device) => device.price == null || device.price === "");
    if (unpriced.length) {
      switchView("sportsTeams");
      return asstBad(`${team.name} багт ${unpriced.map((device) => device.service.name).join(", ")}-ийн үнэ тохируулаагүй байна. «Спортын баг» хуудсыг нээлээ — «Төхөөрөмжийн үнэ»-ээс тохируулаад дахин бичнэ үү.`);
    }
    const time = parsed.time || new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Ulaanbaatar", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date());
    const day = parsed.date || bookingDateToday();
    const request = crypto.randomUUID();
    asstConfirm("Багийн гишүүний оролтыг бүртгэх үү?", [
      ["Баг", team.name], ["Гишүүн", member.full_name],
      ["Төхөөрөмж", devices.map((device) => `${device.service.name} ${money(device.price)}`).join(" + ")],
      ["Хэзээ", `${day} ${time}`],
    ], "Бүртгэх", async () => {
      const result = await sb.rpc("record_sports_member_visit", {
        p_team_id: team.id, p_member_id: member.id, p_devices: devices.map((device) => ({ service_id: device.service.id, price: Number(device.price) })),
        p_visited_at: `${day}T${time}:00+08:00`, p_staff_id: who.employee.id, p_note: "", p_request_id: request,
      });
      if (result.error) throw result.error;
      done();
      asstSay(`${team.name} · ${member.full_name} — ${devices.length} төхөөрөмжийн оролт бүртгэгдлээ.`, { tone: "ok" });
    });
  };
  if (close.length === 1) return visit(close[0]);
  if (!roster.length) return asstBad(`${team.name} багт гишүүн бүртгэгдээгүй. «баг ${team.name} гишүүн нэм Нэр» гэж нэмнэ үү.`);
  asstSay(rest && !close.length ? `${team.name} багт «${rest}» гэсэн гишүүн алга. Аль гишүүн бэ?` : `${team.name} — аль гишүүн бэ?`, {
    actions: [...(close.length ? close : roster).slice(0, 14).map((member) => ({ label: member.full_name, run: () => { asstUser(member.full_name); visit(member); } })), asstCancel()],
  });
}

/* ══ answering questions ══
   «өнөөдөр хэдэн үйлчлүүлэгч үйлчлүүлсэн бэ», «энэ сарын орлого хэд вэ».
   Every answer is worked out from the rows already loaded for the
   dashboard — the same rows the screens show — so the assistant can only
   say what the employee is allowed to see, and nothing is ever written. */

/* the day or stretch of days a question is about; today when none was said */
function asstSpan(parsed) {
  const today = bookingDateToday();
  if (parsed.range) return { ...parsed.range, single: false, title: `${parsed.range.label} (${parsed.range.from} – ${parsed.range.to})` };
  const day = parsed.date || today;
  return { from: day, to: day, single: true, label: describeDay(day, today), title: describeDay(day, today) };
}
const asstIn = (day, span) => !!day && day >= span.from && day <= span.to;
const asstWho = (name) => String(name || "").trim().replace(/\s+/g, " ").toLocaleLowerCase("mn");
const asstUbDay = (iso) => (iso ? new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ulaanbaatar" }).format(new Date(iso)) : "");
const asstList = (items, limit = 20) => items.slice(0, limit).join(", ") + (items.length > limit ? ` … (+${items.length - limit})` : "");
/* bookings of the span that were not cancelled */
const asstBooked = (span) => cache.bookings.filter((row) => row.status !== "cancelled" && asstIn(asstDay(row), span));
/* has this booking actually happened — its time has come, or it is marked so */
const asstHappened = (row) => Date.parse(row.starts_at) <= Date.now() || row.status === "done" || row.payment_status === "paid" || !!row.performed_by;

function asstAnswer(parsed, line) {
  const span = asstSpan(parsed);
  const topics = {
    served: asstAnswerServed, bookings: asstAnswerBookings, income: asstAnswerIncome, devices: asstAnswerDevices,
    staff: asstAnswerStaff, working: asstAnswerWorking, pending: asstAnswerPending, unpaid: asstAnswerUnpaid,
    next: asstAnswerNext, newcustomers: asstAnswerNewCustomers, cancelled: asstAnswerCancelled, packages: asstAnswerPackages,
    shift: asstAnswerShift,
  };
  if (parsed.topic === "history") return asstAnswerHistory(parsed, line);
  return (topics[parsed.topic] || asstAnswerServed)(span, parsed, line);
}

/* how many customers were served */
function asstAnswerServed(span) {
  const rows = asstBooked(span);
  const came = rows.filter(asstHappened);
  const waiting = rows.length - came.length;
  const people = new Map();
  came.forEach((row) => people.set(asstWho(row.customer_name), row.customer_name));
  const viaBooking = people.size;
  /* a package visit written up with no booking behind it is a customer served too */
  const contracts = new Map(cache.contracts.map((contract) => [Number(contract.id), contract]));
  const visits = cache.redemptions.filter((visit) => asstIn(visit.used_on, span));
  visits.forEach((visit) => {
    const name = contracts.get(Number(visit.contract_id))?.customer_label;
    if (name && !people.has(asstWho(name))) people.set(asstWho(name), name);
  });
  cache.sessions.filter((session) => asstIn(session.session_date, span)).forEach((session) => {
    if (session.customer_label && !people.has(asstWho(session.customer_label))) people.set(asstWho(session.customer_label), session.customer_label);
  });
  const paid = came.filter((row) => row.payment_status === "paid").length;
  const lines = [`${span.title}: ${people.size} үйлчлүүлэгч үйлчлүүлсэн.`, ""];
  lines.push(`Захиалгаар: ${viaBooking} хүн · ${came.length} цаг`);
  if (visits.length) lines.push(`Багцын оролт: ${visits.reduce((sum, visit) => sum + (Number(visit.units) || 1), 0)}${people.size > viaBooking ? ` (үүнээс захиалгагүй ${people.size - viaBooking} хүн)` : ""}`);
  if (came.length) lines.push(`Төлбөр бүртгэгдсэн: ${paid} цаг`);
  if (waiting) lines.push(`Цаг нь болоогүй: ${waiting} захиалга`);
  if (people.size) lines.push("", "Нэрс: " + asstList([...people.values()]));
  asstSay(lines.join("\n"), { actions: span.single ? [asstType("Хуваарь харах", `${span.from} хуваарь`)] : [] });
}

/* how many bookings, and on what */
function asstAnswerBookings(span) {
  const rows = asstBooked(span);
  const cancelled = cache.bookings.filter((row) => row.status === "cancelled" && asstIn(asstDay(row), span)).length;
  const lines = [`${span.title}: ${rows.length} захиалга.`];
  if (rows.length) {
    const done = rows.filter(asstHappened).length;
    lines.push("", `Болсон: ${done} · Цаг нь болоогүй: ${rows.length - done}`);
    lines.push(...asstByDevice(rows).map(([name, count]) => `${name}: ${count}`));
  }
  if (cancelled) lines.push("", `Цуцлагдсан: ${cancelled}`);
  asstSay(lines.join("\n"), { actions: span.single ? [asstType("Хуваарь харах", `${span.from} хуваарь`)] : [] });
}

/* bookings counted under the device whose calendar they sit on, busiest first */
function asstByDevice(rows) {
  const counts = new Map();
  rows.forEach((row) => {
    const calendar = cache.services.find((service) => Number(service.id) === bookingCalendar(row));
    const name = calendar?.name || asstServiceOf(row)?.name || row.service || "—";
    counts.set(name, (counts.get(name) || 0) + 1);
  });
  return [...counts.entries()].sort((x, y) => y[1] - x[1]);
}

function asstAnswerDevices(span) {
  const ranked = asstByDevice(asstBooked(span).filter(asstHappened));
  if (!ranked.length) return void asstSay(`${span.title}: төхөөрөмж ашигласан захиалга алга.`);
  asstSay(`${span.title} — төхөөрөмжийн ачаалал:\n\n${ranked.map(([name, count], i) => `${i + 1}. ${name} — ${count} цаг`).join("\n")}`);
}

/* money taken, by how it was paid */
function asstAnswerIncome(span) {
  const own = selectedSharedStaff();
  const rows = cache.sales.filter((sale) => asstIn(sale.sale_date, span) && isReportableSale(sale) && (!own || saleBelongsToStaff(sale, own)));
  const scope = own ? ` · ${own.name}` : me?.role === "staff" ? " · таны бүртгэсэн" : "";
  if (!rows.length) return void asstSay(`${span.title}${scope}: борлуулалт бүртгэгдээгүй байна.`);
  const sum = (column) => rows.reduce((total, sale) => total + Number(sale[column] || 0), 0);
  const parts = [["khan", "khan"], ["golomt", "golomt"], ["cash", "cash"], ["invoice", "invoice"], ["barter", "barter"], ["gift_card", "gift_card"], ["internal", "internal_amount"]]
    .map(([method, column]) => [method, sum(column)]).filter(([, amount]) => amount > 0);
  asstSay(`${span.title} — борлуулалт${scope}: нийт ${money(sum("total"))} · ${rows.length} гүйлгээ\n\n${parts.map(([method, amount]) => `${METHOD_LABEL[method]}: ${money(amount)}`).join("\n")}`, {
    actions: [{ label: "Тайланг нээх", run: () => switchView("reports") }],
  });
}

/* what each employee did */
function asstAnswerStaff(span) {
  const sessions = new Map(), takings = new Map();
  asstBooked(span).forEach((row) => { if (row.performed_by) sessions.set(Number(row.performed_by), (sessions.get(Number(row.performed_by)) || 0) + 1); });
  cache.sales.filter((sale) => asstIn(sale.sale_date, span) && isReportableSale(sale) && sale.staff_id).forEach((sale) => takings.set(Number(sale.staff_id), (takings.get(Number(sale.staff_id)) || 0) + Number(sale.total || 0)));
  const rows = cache.staff.filter((person) => sessions.has(Number(person.id)) || takings.has(Number(person.id)))
    .map((person) => ({ name: person.name, sessions: sessions.get(Number(person.id)) || 0, total: takings.get(Number(person.id)) || 0 }))
    .sort((x, y) => y.sessions - x.sessions || y.total - x.total);
  if (!rows.length) return void asstSay(`${span.title}: ажилтнаар бүртгэгдсэн үйлчилгээ, борлуулалт алга.`);
  asstSay(`${span.title} — ажилтнаар:\n\n${rows.map((row) => `${row.name} — ${row.sessions} үйлчилгээ үзүүлсэн · борлуулалт ${money(row.total)}`).join("\n")}`);
}

/* who is at work right now */
function asstAnswerWorking() {
  const today = localDateKey(new Date());
  const at = (iso) => new Date(iso).toLocaleTimeString("mn-MN", { hour: "2-digit", minute: "2-digit" });
  const rows = cache.attendance.filter((row) => row.work_date === today && row.clock_in);
  if (!rows.length) {
    const due = cache.schedule.filter((shift) => shift.work_date === bookingDateToday()).map(asstShiftName);
    return void asstSay("Өнөөдөр ирсэн цагаа бүртгэсэн ажилтан алга." + (due.length ? `\n\nЭэлжийн хуваариар: ${due.join(", ")}` : ""));
  }
  const latest = new Map();
  rows.forEach((row) => { const seen = latest.get(Number(row.staff_id)); if (!seen || String(row.clock_in) > String(seen.clock_in)) latest.set(Number(row.staff_id), row); });
  const lines = [...latest.values()].map((row) => {
    const name = cache.staff.find((person) => Number(person.id) === Number(row.staff_id))?.name || row.staff_name || "—";
    return row.clock_out ? `${name} — ${at(row.clock_in)}–${at(row.clock_out)} (гарсан)` : `${name} — ${at(row.clock_in)}-оос ажиллаж байна`;
  });
  const working = [...latest.values()].filter((row) => !row.clock_out).length;
  asstSay(`Одоо ${working} ажилтан ажиллаж байна.\n\n${lines.join("\n")}`);
}

/* the time has passed but nothing says the customer came */
function asstAnswerPending(span) {
  const rows = asstBooked(span).filter((row) => Date.parse(row.starts_at) <= Date.now() && row.status !== "done" && row.payment_status !== "paid" && !row.performed_by && row.booking_kind !== "package")
    .sort((x, y) => String(x.starts_at).localeCompare(String(y.starts_at)));
  if (!rows.length) return void asstSay(`${span.title}: цаг нь өнгөрсөн бүх захиалга биелсэн эсвэл төлөгдсөн гэж тэмдэглэгдсэн.`);
  asstSay(`${span.title}: ${rows.length} захиалгын цаг өнгөрсөн ч ирсэн, төлсөн гэж тэмдэглээгүй байна.\n\n${rows.slice(0, 20).map(asstBookingLine).join("\n")}`);
}

/* served, not on a package, and no payment recorded */
function asstAnswerUnpaid(span) {
  const rows = asstBooked(span).filter((row) => row.payment_status !== "paid" && row.booking_kind !== "package" && Date.parse(row.starts_at) <= Date.now());
  if (!rows.length) return void asstSay(`${span.title}: төлбөр нь бүртгэгдээгүй захиалга алга.`);
  const owing = new Map();
  rows.forEach((row) => {
    const entry = owing.get(asstWho(row.customer_name)) || { name: row.customer_name, total: 0, count: 0 };
    entry.total += Number(asstServiceOf(row)?.price || 0);
    entry.count += 1;
    owing.set(asstWho(row.customer_name), entry);
  });
  const list = [...owing.values()].sort((x, y) => y.total - x.total);
  const total = list.reduce((sum, entry) => sum + entry.total, 0);
  asstSay(`${span.title}: ${list.length} үйлчлүүлэгчийн төлбөр бүртгэгдээгүй · нийт ${money(total)}\n\n${list.slice(0, 20).map((entry) => `${entry.name} — ${entry.count} цаг · ${money(entry.total)}`).join("\n")}`, {
    /* one tap from the answer to recording the payment */
    actions: span.single && span.from === bookingDateToday() ? list.slice(0, 6).map((entry) => asstType(`${entry.name} төлбөр`)) : [],
  });
}

function asstAnswerNext() {
  const rows = cache.bookings.filter((row) => row.status !== "cancelled" && Date.parse(row.starts_at) > Date.now())
    .sort((x, y) => String(x.starts_at).localeCompare(String(y.starts_at)));
  if (!rows.length) return void asstSay("Урд хүлээгдэж буй захиалга алга.");
  asstSay(`Дараагийн захиалга:\n\n${rows.slice(0, 5).map(asstBookingLine).join("\n")}`);
}

function asstAnswerNewCustomers(span) {
  const rows = cache.customers.filter((customer) => asstIn(asstUbDay(customer.created_at), span));
  if (!rows.length) return void asstSay(`${span.title}: шинээр бүртгэгдсэн үйлчлүүлэгч алга.`);
  asstSay(`${span.title}: ${rows.length} шинэ үйлчлүүлэгч бүртгэгдсэн.\n\n${asstList(rows.map((customer) => customer.full_name))}`);
}

function asstAnswerCancelled(span) {
  const rows = cache.bookings.filter((row) => row.status === "cancelled" && asstIn(asstDay(row), span)).sort((x, y) => String(x.starts_at).localeCompare(String(y.starts_at)));
  if (!rows.length) return void asstSay(`${span.title}: цуцлагдсан захиалга алга.`);
  asstSay(`${span.title}: ${rows.length} захиалга цуцлагдсан.\n\n${rows.slice(0, 20).map(asstBookingLine).join("\n")}`);
}

function asstAnswerPackages(span, parsed, line = "") {
  const all = contractRows().map((row) => ({ ...row, __state: packageStateOf(row) }));
  /* «идэвхтэй багцтай хүмүүс», «хэний багц дуусах гэж байна» — about the holders, not the period */
  const nearlyDone = /дуусах|дуусч|дуусаж|duusah|duusch|duusaj/i.test(line);
  if (nearlyDone || /идэвхтэй|idevhtei|үлдсэн|uldsen|үлдэгд|uldegd|хэн|hen\b/i.test(line)) {
    let holders = all.filter((row) => row.__state === "active").sort((x, y) => (x.__left ?? 1e9) - (y.__left ?? 1e9));
    if (nearlyDone) holders = holders.filter((row) => row.__left != null && row.__left <= 2);
    if (!holders.length) return void asstSay(nearlyDone ? "Дуусах дөхсөн (2 ба түүнээс бага эрх үлдсэн) идэвхтэй багц алга." : "Идэвхтэй багц алга.");
    return void asstSay(`${nearlyDone ? "Дуусах дөхсөн багц" : "Идэвхтэй багц"}: ${holders.length}\n\n${holders.slice(0, 25).map((row) => `${row.__customer} — ${row.__left == null ? "хязгааргүй" : row.__left + " үлдсэн"} · ${row.__label}`).join("\n")}${holders.length > 25 ? `\n… бусад ${holders.length - 25}` : ""}`);
  }
  const sold = all.filter((row) => asstIn(row.purchased_on, span));
  const active = all.filter((row) => row.__state === "active").length;
  const visits = cache.redemptions.filter((visit) => asstIn(visit.used_on, span)).reduce((sum, visit) => sum + (Number(visit.units) || 1), 0);
  const lines = [`${span.title}: ${sold.length} багц зарагдсан · багцын ${visits} оролт.`];
  if (sold.length) lines.push("", ...sold.slice(0, 15).map((row) => `${row.__customer} — ${row.__label}`));
  lines.push("", `Одоо идэвхтэй багц: ${active}`);
  asstSay(lines.join("\n"));
}

/* one customer: how often, and when last */
function asstAnswerHistory(parsed, line) {
  /* «сүүлд хэзээ ирсэн бэ» with no name is about the customer in hand */
  if (!parsed.name && !parsed.phone) {
    const known = asstRecall();
    if (known) { parsed.name = known.full_name; parsed.customers = [known]; }
  }
  asstOneCustomer(parsed, line, (customer) => {
    const mine = (name, phone) => asstSame(name, customer.full_name) && (!phone || !customer.phone || normalizePhone(phone) === normalizePhone(customer.phone));
    const rows = cache.bookings.filter((row) => row.status !== "cancelled" && mine(row.customer_name, row.phone));
    const past = rows.filter(asstHappened).sort((x, y) => String(y.starts_at).localeCompare(String(x.starts_at)));
    const ahead = rows.filter((row) => !asstHappened(row)).sort((x, y) => String(x.starts_at).localeCompare(String(y.starts_at)));
    const contractIds = new Set(asstContractsOf(customer).map((row) => Number(row.id)));
    const visits = cache.redemptions.filter((visit) => contractIds.has(Number(visit.contract_id))).sort((x, y) => String(y.used_on).localeCompare(String(x.used_on)));
    const sales = cache.sales.filter((sale) => isReportableSale(sale) && mine(sale.customer_name, sale.phone));
    const ledger = cache.sessions.filter((session) => asstSame(session.customer_label, customer.full_name)).map((session) => session.session_date).sort();
    const lastDay = [past[0] && asstDay(past[0]), visits[0]?.used_on, ledger.at(-1), sales.map((sale) => sale.sale_date).sort().at(-1)].filter(Boolean).sort().at(-1);
    const lines = [asstCustomerLine(customer), ""];
    if (!lastDay) lines.push("Ирсэн бүртгэл алга.");
    else {
      lines.push(`Сүүлд ирсэн: ${describeDay(lastDay, bookingDateToday())}${past[0] && asstDay(past[0]) === lastDay ? ` · ${asstServiceOf(past[0])?.name || past[0].service || ""}` : ""}`);
      lines.push(`Захиалгаар ирсэн: ${past.length} удаа`);
      if (visits.length) lines.push(`Багцын оролт: ${visits.reduce((sum, visit) => sum + (Number(visit.units) || 1), 0)}`);
      if (sales.length) lines.push(`Төлсөн: ${money(sales.reduce((sum, sale) => sum + Number(sale.total || 0), 0))} · ${sales.length} гүйлгээ`);
    }
    if (ahead.length) lines.push("", "Урд байгаа захиалга:", ...ahead.slice(0, 3).map(asstBookingLine));
    const packs = asstContractsOf(customer).filter((row) => row.__state === "active");
    if (packs.length) lines.push("", "Идэвхтэй багц:", ...packs.slice(0, 4).map(asstContractLine));
    asstSay(lines.join("\n"));
  }, "Хэний тухай вэ? Нэр эсвэл утасны дугаарыг бичнэ үү.");
}

/* who is on shift — the plan from the Work Schedule sheet */
const asstShiftName = (shift) => shift.staff_name + (shift.shift_start ? ` ${String(shift.shift_start).slice(0, 5)}–${String(shift.shift_end || "").slice(0, 5)}` : "");
function asstAnswerShift(span, parsed) {
  const today = bookingDateToday();
  if (!cache.schedule.length) return void asstSay("Ээлжийн хуваарь ороогүй байна. Sheet-ийн «Work Schedule»-ийг импортлосны дараа харагдана.");
  /* «Чимгээ хэзээ ажиллах вэ» — one person's coming shifts */
  const person = parsed?.name ? findNamed(parsed.name, cache.staff).item : null;
  if (person) {
    const asked = !!(parsed.range || parsed.date);
    const days = cache.schedule.filter((shift) => asstSame(shift.staff_name, person.name) && (asked ? asstIn(shift.work_date, span) : shift.work_date >= today)).slice(0, asked ? 40 : 10);
    if (!days.length) return void asstSay(`${person.name} — ${asked ? span.title + ":" : "урд"} ээлж алга.`);
    return void asstSay(`${person.name} — ${asked ? span.title : "дараагийн ээлжүүд"}:\n\n${days.map((shift) => describeDay(shift.work_date, today) + (shift.shift_start ? ` · ${String(shift.shift_start).slice(0, 5)}–${String(shift.shift_end || "").slice(0, 5)}` : "")).join("\n")}`);
  }
  const byDay = new Map();
  cache.schedule.filter((shift) => asstIn(shift.work_date, span)).forEach((shift) => {
    if (!byDay.has(shift.work_date)) byDay.set(shift.work_date, []);
    byDay.get(shift.work_date).push(asstShiftName(shift));
  });
  if (!byDay.size) return void asstSay(`${span.title}: ээлжийн хуваарьт бүртгэл алга.`);
  const days = [...byDay.keys()].sort();
  if (span.single) return void asstSay(`${span.title} — ээлжинд: ${byDay.get(days[0]).join(", ")}`);
  asstSay(`${span.title} — ээлжийн хуваарь:\n\n${days.slice(0, 31).map((day) => `${describeDay(day, today)}: ${byDay.get(day).join(", ")}`).join("\n")}`);
}

/* the next two weeks of the plan, on the attendance page */
function renderShiftPlan() {
  const host = $("shiftPlanBody");
  if (!host) return;
  const today = bookingDateToday();
  const panel = $("shiftPlanPanel");
  const rows = cache.schedule.filter((shift) => shift.work_date >= today);
  if (panel) panel.style.display = cache.schedule.length ? "" : "none";
  host.replaceChildren();
  const byDay = new Map();
  rows.forEach((shift) => { if (!byDay.has(shift.work_date)) byDay.set(shift.work_date, []); byDay.get(shift.work_date).push(asstShiftName(shift)); });
  [...byDay.keys()].sort().slice(0, 14).forEach((day) => {
    const tr = document.createElement("tr");
    tr.appendChild(cell(describeDay(day, today), day === today ? "t-strong" : "t-mono"));
    tr.appendChild(cell(byDay.get(day).join(", ")));
    host.appendChild(tr);
  });
  if (!byDay.size) host.innerHTML = '<tr><td colspan="2"><div class="empty">Өнөөдрөөс хойш ээлжийн хуваарь алга.</div></td></tr>';
}

/* ── go to a page ── */
function asstOpenPage(parsed) {
  const wanted = nameKey(parsed.target).replace(/[^a-z0-9]/g, "");
  const buttons = [...document.querySelectorAll(".nav-item[data-view]")].filter((button) => button.offsetParent !== null);
  const hit = wanted.length >= 2 ? buttons.find((button) => nameKey(button.textContent).replace(/[^a-z0-9]/g, "").includes(wanted)) : null;
  if (!hit) {
    return void asstSay("Аль хуудас вэ?", { actions: buttons.map((button) => ({ label: button.textContent.replace(/^[^\p{L}]+/u, "").trim(), run: () => button.click() })) });
  }
  hit.click();
  asstSay(`«${hit.textContent.replace(/^[^\p{L}]+/u, "").trim()}» хуудсыг нээлээ.`);
}

function wireAssistant() {
  const panel = $("asstPanel"), opener = $("asstOpen");
  if (!panel || !opener) return;
  let greeted = false;
  const show = (open) => {
    panel.hidden = !open;
    opener.hidden = open;
    opener.setAttribute("aria-expanded", String(open));
    if (open) {
      if (!greeted) { greeted = true; asstHelp("Сайн байна уу. Хийх зүйлээ бичээрэй — ажилтны хийдэг бүх зүйлийг би бүртгэж чадна:"); }
      $("asstInput").focus();
    }
  };
  opener.addEventListener("click", () => show(true));
  $("asstClose").addEventListener("click", () => show(false));
  panel.addEventListener("keydown", (event) => { if (event.key === "Escape") show(false); });
  $("asstForm").addEventListener("submit", (event) => {
    event.preventDefault();
    const input = $("asstInput");
    const text = input.value.trim();
    if (!text) return;
    input.value = "";
    asstUser(text);
    asstHandle(text);
  });
}

// Daily workspace. Actions delegate to existing forms and never submit them.
function wireDailyWorkspace() {
  const main = document.querySelector('#shell .main');
  if (!main || $('deskTools')) return;
  const tools = document.createElement('div');
  tools.id = 'deskTools';
  tools.innerHTML = `
    <button id="deskLookup" aria-haspopup="dialog"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg>Нэр, утас, захиалга хайх<kbd>/</kbd></button>
    <button id="deskBook">＋ Цаг авах</button><button id="deskClient">＋ Үйлчлүүлэгч</button>
    <button id="deskSale" hidden>＋ Борлуулалт</button><button id="deskCheck">Төлбөр шалгах</button>`;
  main.prepend(tools);
  const side=document.querySelector('#shell .side');
  for(const id of ['Overview','Bookings','Customers','Packages','GiftCards','SportsTeams','Messages','Reports','Ledger','Expenses','Coverage','Services','Attendance','Staff','Payroll','Inventory','Users']){
    const button=$('nav'+id);
    if(button)side.insertBefore(button,side.querySelector('.side-foot'));
  }
  const box = document.createElement('section');
  box.id='deskDay';
  box.innerHTML = `<div class="deskHeading"><h2>Өнөөдрийн ирэлт</h2><span id="deskDate"></span></div>
    <div id="deskStats"></div><div id="deskQueue"></div>
    <details id="deskMore"><summary>Төхөөрөмжийн захиалга ба багцын хугацаа</summary><div id="deskDevices"></div><div id="deskExpiry"></div></details>`;
  document.querySelector('[data-panel="overview"] .page-head').after(box);
  const dialog=document.createElement('dialog');
  dialog.id='deskDialog';
  dialog.setAttribute('aria-label','Нэгдсэн хайлт');
  dialog.innerHTML=`<div class="deskHeading"><h2>Нэгдсэн хайлт</h2><button type="button" class="btn-sm ghost">Хаах ✕</button></div>
    <input type="search" autocomplete="off" class="ctl" placeholder="Нэр, утас, захиалгын дугаар" aria-label="Нэр, утас, захиалгын дугаар">
    <div id="deskHits" aria-live="polite"></div>`;
  main.append(dialog);
  const input=dialog.querySelector('input'), hits=$('deskHits');
  const node=(tag,text)=>{const el=document.createElement(tag);el.textContent=text;return el};
  function action(host,title,detail,run) {
    const button=node('button','');
    button.type='button';
    button.append(node('strong',title),node('span',detail));
    button.onclick=run; host.append(button); return button;
  }
  function openPage(id) {
    const nav=$(id);
    if (!nav?.getClientRects().length) return false;
    dialog.close(); nav.click(); window.scrollTo(0,0); return true;
  }
  function showStage(stage,query='') {
    if(!openPage('navBookings'))return;
    $('todaySearch').value=query;
    todayStage=stage;
    renderTodayDesk({listOnly:true});
    $('todayDesk').scrollIntoView({block:'start'});
  }
  $('deskBook').onclick=()=>{
    if(!openPage('navBookings'))return;
    if(bookingsLoadState==='ready') $('todayNewBooking').click();
    else $('todayDesk').scrollIntoView();
  };
  $('deskClient').onclick=()=>{
    if(!openPage('navCustomers'))return;
    if($('cusForm').style.display==='none') $('cusAdd').click();
    $('cusForm').scrollIntoView({block:'center'});
    $('cusName').focus({preventScroll:true});
  };
  $('deskSale').onclick=()=>{
    if(!isAdminUser()||!openPage('navReports'))return;
    if($('ledForm').style.display==='none') $('repSales').click();
    else {
      const panel=$('ledForm').closest('[data-panel]');
      if(panel) switchView(panel.dataset.panel);
    }
    $('ledForm').scrollIntoView({block:'center'});
  };
  $('deskCheck').onclick=()=>showStage('payment');
  function detail(row){
    if(openPage('navPackages'))openContractDetail(row);
  }
  function search(){
    hits.replaceChildren();hits.scrollTop=0;
    const q=input.value.trim().toLowerCase();
    if(q.length<2){hits.append(node('p','Хамгийн багадаа 2 тэмдэгт оруулна уу.'));return}
    if(bookingsLoadState==='loading'){hits.append(node('p','Бүртгэл уншиж байна…'));return}
    const digits=/^[+\d ()-]+$/.test(q)?normalizePhone(q):'';
    const match=(n,p)=>digits?normalizePhone(p).includes(digits):matchesName(n||'',q);
    function group(label,rows,draw){
      if(!rows.length)return;
      hits.append(node('h3',label+' · '+rows.length));
      rows.slice(0,8).forEach(draw);
      if(rows.length>8)hits.append(node('p','Эхний 8 үр дүн. Хайлтаа нарийвчилна уу.'));
    }
    group('Үйлчлүүлэгч',cache.customers.filter(c=>match(c.full_name,c.phone)),c=>{
      action(hits,c.full_name,c.phone||'Утасгүй',()=>{
        hits.replaceChildren();hits.scrollTop=0;
        action(hits,'← Хайлтын үр дүн',q,search);
        action(hits,c.full_name,(c.phone||'')+' · Бүртгэл нээх',()=>{
          if(!openPage('navCustomers'))return;
          $('cusSearch').value=c.phone||c.full_name;renderCustomers();
        });
        const phone=normalizePhone(c.phone);
        const visits=cache.bookings.filter(b=>phone&&normalizePhone(b.phone)===phone&&nameKey(b.customer_name||'')===nameKey(c.full_name||'')&&!b.team_id);
        hits.append(node('h3','Нэр, утас таарсан сүүлийн үйлчилгээ'));
        if(!visits.length)hits.append(node('p','Тохирох захиалга олдсонгүй.'));
        visits.sort((a,b)=>String(b.starts_at).localeCompare(String(a.starts_at))).slice(0,6).forEach(b=>hits.append(node('p',bookingLabel(b))));
        drawContracts(contractRows().filter(r=>nameKey(r.__customer)===nameKey(c.full_name||'')));
      });
    });
    function bookingLabel(b){
      return [b.booked_date,b.booked_time,cache.services.find(s=>Number(s.id)===Number(b.service_id))?.name||b.service,STATUS_MN[b.status]||b.status,b.ref].filter(Boolean).join(' · ');
    }
    function drawContracts(rows){
      if(cache.deskPackagesReady===false){hits.append(node('p','Багцын мэдээлэл бүрэн уншигдсангүй.'));return}
      group('Нэр таарсан багц · эзэмшигчийг нягтална уу',rows,r=>action(hits,r.__customer+' · '+r.__label,
        'Үлдэгдэл '+(r.__left??'—')+' · '+(r.expires_on||'Хугацаагүй')+' · '+(CPK_STATUS[packageStateOf(r)]||[r.status])[0],()=>detail(r)));
    }
    if(!digits)drawContracts(contractRows().filter(r=>matchesName(r.__customer,q)||r.__label.toLowerCase().includes(q)));
    if(bookingsLoadState==='ready')group('Захиалга',cache.bookings.filter(b=>match(b.customer_name,b.phone)||[b.ref,b.booking_group].some(x=>String(x||'').toLowerCase().includes(q))),b=>{
      if(b.booked_date===bookingDateToday()&&b.status!=='cancelled')action(hits,b.customer_name,bookingLabel(b),()=>showStage('all',b.ref||b.customer_name));
      else hits.append(node('p',(b.customer_name||'')+' · '+bookingLabel(b)));
    });
    else hits.append(node('p','Захиалгын мэдээлэл бэлэн биш байна.'));
    if(!hits.childElementCount)hits.append(node('p','Илэрц олдсонгүй.'));
  }
  dialog.querySelector('button').onclick=()=>dialog.close();
  dialog.onclose=()=>{hits.replaceChildren();input.value=''};
  $('deskLookup').onclick=()=>{dialog.showModal();input.focus();search()};
  input.oninput=search;
  document.addEventListener('keydown',e=>{
    if(e.key==='/'&&!e.ctrlKey&&!e.altKey&&!e.metaKey&&!e.target.closest('input,textarea,select,[contenteditable]')&&tools.getClientRects().length&&!document.querySelector('dialog[open]')){
      e.preventDefault();$('deskLookup').click();
    }
  });
  function refresh(){
    $('deskSale').hidden=!isAdminUser();
    box.hidden=!isAdminUser();
    if(!main.getClientRects().length||bookingsLoadState==='loading'){dialog.close();hits.replaceChildren();input.value=''}
    if(!main.getClientRects().length)return
    if(box.hidden)return
    const day=bookingDateToday();
    $('deskDate').textContent=day.replaceAll('-','.')+' · Улаанбаатар';
    const stats=$('deskStats'),queue=$('deskQueue'),devices=$('deskDevices'),expiry=$('deskExpiry');
    for(const el of [stats,queue,devices,expiry])el.replaceChildren();
    const ready=bookingsLoadState==='ready';
    $('deskMore').hidden=!ready;
    if(!ready){action(stats,'Цагийн хуваарь',bookingsLoadState==='error'?'Дахин шалгах →':'Уншиж байна…',()=>showStage('all'));return}
    for(const [stage,label] of Object.entries({all:'Нийт захиалга',waiting:'Ирэх',service:'Үйлчилгээ',payment:'Төлбөр шалгах',done:'Дууссан'})){
      const count=document.querySelector('#todayStages [data-stage="'+stage+'"] span')?.textContent||'—';
      action(stats,count,label,()=>showStage(stage)).dataset.kind=stage;
    }
    if(cache.deskSalesReady){
      const net=cache.sales.filter(r=>r.sale_date===day&&!r.archived_at&&isReportableSale(r))
        .reduce((n,r)=>n+Number(r.cash||0)+Number(r.golomt||0)+Number(r.khan||0)-Number(r.refund||0),0);
      queue.append(node('h3','Өнөөдрийн цэвэр орлого · Бэлэн + Хаан + Голомт − буцаалт'));
      queue.append(node('strong',money(net)));
    }
    const slots=cache.bookings.filter(b=>b.booked_date===day&&b.status!=='cancelled');
    const next=slots.filter(b=>['pending','confirmed'].includes(b.status)&&!b.arrived_at).sort((a,b)=>String(a.starts_at).localeCompare(String(b.starts_at)));
    if(next.length)queue.append(node('h3','Ирэх үйлчилгээ · цагийн дарааллаар'));
    next.slice(0,3).forEach(b=>action(queue,[b.booked_time,b.customer_name].filter(Boolean).join('  ·  '),[cache.services.find(s=>Number(s.id)===Number(b.service_id))?.name||b.service,STATUS_MN[b.status]].filter(Boolean).join(' · '),()=>showStage('waiting',b.ref||b.customer_name)));
    const counts=new Map();
    for(const b of slots){
      const label=cache.services.find(s=>Number(s.id)===bookingCalendar(b))?.name||b.service||'Бусад';
      counts.set(label,(counts.get(label)||0)+1);
    }
    devices.append(node('h3','Өнөөдрийн захиалсан үйлчилгээ'));
    for(const [label,n] of counts)devices.append(node('span',label+' · '+n));
    if(!slots.length)devices.append(node('p','Захиалга алга.'));
    if(cache.deskPackagesReady===false){expiry.append(node('p','Багцын мэдээлэл бүрэн уншигдсангүй.'));return}
    const soon=contractRows().filter(r=>r.expires_on&&packageStateOf(r)==='active'&&Date.parse(r.expires_on)-Date.parse(day)<=6*86400000).sort((a,b)=>a.expires_on.localeCompare(b.expires_on));
    expiry.append(node('h3','7 хоногт дуусах багц · '+soon.length));
    soon.forEach(r=>action(expiry,r.__customer+' · '+r.__label,r.expires_on+' · Үлдэгдэл '+(r.__left??'—'),()=>detail(r)));
  }
  new MutationObserver(refresh).observe($('todayList'),{childList:true});
  new MutationObserver(()=>{dialog.close();refresh()}).observe($('shell'),{attributes:true,attributeFilter:['style']});
  new MutationObserver(refresh).observe($('meRole'),{childList:true});
  new MutationObserver(refresh).observe($('cpkBody'),{childList:true});
  refresh();
}

function wireAdminTasks(){
 const panel=document.querySelector('[data-panel="coverage"]');
 if(!panel||$('xlHome'))return;
 $('navCoverage').lastChild.textContent=' Excel • Оруулах, татах';
 $('navBookings').lastChild.textContent=' Хүлээн авах, цаг';
 const history=document.createElement('details');
 history.className='panel';
 const heading=document.createElement('summary');
 heading.textContent='Өмнөх Excel шилжилтийн тайлан';
 heading.style.cursor='pointer';history.append(heading,...panel.children);
 const home=document.createElement('div');
 home.id='xlHome';
 panel.append(home,history);
 const bar=document.createElement('div');
 bar.id='cryoTasks';
 bar.setAttribute('aria-label','Хүлээн авахын түргэн үйлдэл');
 bar.style.cssText='display:flex;flex-wrap:wrap;gap:8px;margin-bottom:16px';
 $('todayDesk').before(bar);
 const shortcuts=[['bkSchedulePanel','Цагийн хуваарь'],['todayMoney','Авлага, төлөлт'],['todayOps','Ээлжийн ажил'],['todayClose','Өдөр хаахын өмнөх дүн']];
 for(const [id,label] of shortcuts){
  const section=$(id);if(!section)continue;
  const button=document.createElement('button');button.className='btn-sm ghost';button.type='button';button.textContent=label;
  section.style.scrollMarginTop='125px';
  const refresh=()=>{button.hidden=section.hidden||section.style.display==='none'||(id==='todayClose'&&!isAdminUser());button.style.display=button.hidden?'none':''};
  new MutationObserver(refresh).observe(section,{attributes:true,attributeFilter:['hidden','style']});
  new MutationObserver(refresh).observe($('meRole'),{childList:true});
  refresh();
  button.onclick=()=>{if(button.hidden||section.hidden)return;if(section.tagName==='DETAILS')section.open=true;section.scrollIntoView({block:'start'});section.querySelector('summary')?.focus({preventScroll:true})};
  bar.append(button);
 }
 const jump=document.createElement('button');
 jump.type='button';jump.className='btn-sm ghost';jump.textContent='Excel ↗';
 const itemFor={customers:'customers',bookings:'bookings',reports:'sales',ledger:'sales',expenses:'expenses',messages:'contact_messages',packages:'customer_package_contracts',staff:'staff',attendance:'attendance',payroll:'payroll',inventory:'inventory_items',services:'services',sportsTeams:'sports_teams',giftCards:'gift_cards'};
 const tools=$('deskTools');tools.append(jump);
 let session=0;
 function reset(){
  session++;home.replaceChildren();
  jump.hidden=!isAdminUser();jump.style.display=jump.hidden?'none':'';
 }
 new MutationObserver(reset).observe($('meRole'),{childList:true});
 new MutationObserver(()=>{if($('shell').style.display==='none')reset()}).observe($('shell'),{attributes:true,attributeFilter:['style']});
 reset();
 let wanted='';
 jump.onclick=()=>{
  if(!isAdminUser())return;
  wanted=itemFor[document.querySelector('.view.on')?.dataset.panel]||'';
  $('navCoverage').click();
 };
 $('navCoverage').addEventListener('click',async()=>{
  if(!isAdminUser())return;
  window.scrollTo(0,0);
  const token=session;
  const pick=wanted;wanted='';
  try{
   const {mountExcel}=await import('./admin-excel.js');
   if(token!==session||!isAdminUser())return;
   if(!$('xlHub')){
    const host=document.createElement('div');host.id='xlHub';home.replaceChildren(host);
    mountExcel({host,getUser:()=>me,db:()=>sb,today:bookingDateToday,reload:loadAll});
   }
   if(pick&&$('xlSelect')&&!$('xlSelect').disabled){
    $('xlSelect').value=pick;$('xlSelect').dispatchEvent(new Event('change'));
   }
  }catch{if(token===session)home.textContent='Excel хэсгийг нээж чадсангүй. Цэсийг дахин дарна уу.'}
 });
}
