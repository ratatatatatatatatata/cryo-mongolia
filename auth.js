/* ══════════════════════════════════════════════════════════════
   °CRYO Mongolia — customer accounts
   Register / sign in, book while signed in, review your own bookings.
   Employees see their appropriate dashboard link; customers see bookings.
   ══════════════════════════════════════════════════════════════ */

import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";

const CFG = window.CRYO_SUPABASE || {};
const sb = CFG.url && CFG.anonKey ? createClient(CFG.url, CFG.anonKey) : null;

const $ = (id) => document.getElementById(id);
const money = (n) => "₮" + Number(n || 0).toLocaleString("en-US");
const publicText = (text) => window.CryoI18n?.t(text) ?? text;
function authError(error) {
  const message = String(error?.message || "");
  if (/invalid login credentials/i.test(message)) return "Нэвтрэх мэдээлэл буруу байна.";
  if (/email not confirmed/i.test(message)) return "И-мэйл хаягаа эхлээд баталгаажуулна уу.";
  if (/already registered/i.test(message)) return "Энэ и-мэйл хаягаар бүртгэл үүссэн байна.";
  if (/password.*(6|short|least)/i.test(message)) return "Нууц үг хамгийн багадаа 6 тэмдэгттэй байна.";
  if (/rate.limit|too many|seconds/i.test(message)) return "Хүсэлт хэт олон байна. Түр хүлээгээд дахин оролдоно уу.";
  return "Үйлдлийг гүйцэтгэж чадсангүй. Түр хүлээгээд дахин оролдоно уу.";
}
const STATUS_MN = {
  pending: "Хүлээгдэж буй",
  confirmed: "Баталгаажсан",
  done: "Биелсэн",
  cancelled: "Цуцалсан",
};

let session = null;
let profile = null;
let afterLogin = null; // what to run once the visitor is signed in

/* ── shared account state for the rest of the site ── */
window.cryoAuth = {
  ready: !!sb,
  get user() {
    return session ? session.user : null;
  },
  get profile() {
    return profile;
  },
  isAdmin: () => !!profile && (profile.role === "admin" || profile.role === "owner"),
  isEmployee: () => !!profile && ["owner", "admin", "staff"].includes(profile.role),
  require(then) {
    if (!sb) {
      if (then) then();
      return true;
    }
    if (session) {
      if (then) then();
      return true;
    }
    afterLogin = then || null;
    openAuth("signin");
    return false;
  },
};

/* ══════════════════════════════════════════════════════════════
   MARKUP (injected so index.html stays readable)
   ══════════════════════════════════════════════════════════════ */
function injectMarkup() {
  const wrap = document.createElement("div");
  wrap.innerHTML = `
<div class="modal-overlay" id="authOverlay">
  <div class="modal auth-modal">
    <button class="modal-close" data-close-auth>✕</button>
    <h3 id="authTitle">Нэвтрэх</h3>
    <p class="auth-lead" id="authLead">Цаг захиалахын тулд бүртгэлдээ нэвтэрнэ үү.</p>

    <div class="gate-tabs auth-tabs">
      <button type="button" class="on" data-auth-mode="signin">Нэвтрэх</button>
      <button type="button" data-auth-mode="signup">Бүртгүүлэх</button>
    </div>

    <div id="authNote"></div>

    <div class="social-auth-grid">
      <button type="button" class="social-auth-btn facebook" data-social-provider="facebook" aria-label="Facebook-аар үргэлжлүүлэх">
        <span class="social-auth-icon">f</span><span>Facebook-аар үргэлжлүүлэх</span>
      </button>
    </div>
    <div class="auth-divider"><span>эсвэл и-мэйлээр</span></div>

    <form id="cAuthForm">
      <div class="form-group" id="cNameWrap" style="display:none;">
        <label for="c_name">Нэр</label>
        <input type="text" id="c_name" autocomplete="name" placeholder="Таны нэр"/>
      </div>
      <div class="form-group">
        <label for="c_email">И-мэйл</label>
        <input type="email" id="c_email" autocomplete="email" required placeholder="example@mail.mn"/>
      </div>
      <div class="form-group">
        <label for="c_pass">Нууц үг</label>
        <div class="password-control">
          <input type="password" id="c_pass" autocomplete="current-password" required minlength="6" placeholder="••••••••"/>
          <button class="password-toggle" type="button" id="c_pass_toggle" aria-controls="c_pass" aria-pressed="false" aria-label="Нууц үг харуулах">Харах</button>
        </div>
      </div>
      <button type="submit" class="btn btn-primary" id="cAuthBtn" style="width:100%;margin-top:8px;">Нэвтрэх</button>
    </form>
  </div>
</div>

<div class="modal-overlay" id="myOverlay">
  <div class="modal">
    <button class="modal-close" data-close-my>✕</button>
    <h3>Миний захиалга</h3>
    <p class="auth-lead" id="myLead">—</p>
    <div id="myList"></div>
  </div>
</div>`;
  while (wrap.firstElementChild) document.body.appendChild(wrap.firstElementChild);
}

/* ══════════════════════════════════════════════════════════════
   NAV
   ══════════════════════════════════════════════════════════════ */
function renderNav() {
  const login = document.querySelector(".nav-login:not(.acct-trigger)");
  const menu = $("mobileMenu");
  if (!login) return;

  const oldAcct = document.querySelector(".nav-account");
  if (oldAcct) oldAcct.remove();
  document.querySelectorAll("[data-acct-mobile]").forEach((el) => el.remove());

  if (!session) {
    login.style.display = "";
    return;
  }
  login.style.display = "none";

  const name =
    (profile && profile.full_name) ||
    (session.user.user_metadata && session.user.user_metadata.full_name) ||
    session.user.email.split("@")[0];

  const box = document.createElement("div");
  box.className = "nav-account";
  box.innerHTML = `
    <button class="nav-login acct-trigger" type="button" aria-haspopup="true" aria-expanded="false">
      <span class="nl-ic" aria-hidden="true">◐</span><span class="acct-name"></span>
    </button>
    <div class="acct-menu">
      <div class="acct-head"><b class="acct-mail"></b><span class="acct-role"></span></div>
      <button type="button" data-act="mine">Миний захиалга</button>
      <a data-act="admin" href="admin.html">Админ самбар</a>
      <button type="button" data-act="out">Гарах</button>
    </div>`;
  box.querySelector(".acct-name").textContent = name;
  box.querySelector(".acct-mail").textContent = session.user.email;
  const roleLabels = { owner: "Үндсэн админ", admin: "Админ", staff: "Ажилтан", customer: "Үйлчлүүлэгч" };
  box.querySelector(".acct-role").textContent = roleLabels[profile?.role] || "Үйлчлүүлэгч";
  const employeeLink = box.querySelector('[data-act="admin"]');
  employeeLink.textContent = profile?.role === "staff" ? "Ажилтны самбар" : "Админ самбар";
  employeeLink.style.display = window.cryoAuth.isEmployee() ? "" : "none";

  const trigger = box.querySelector(".acct-trigger");
  trigger.addEventListener("click", (e) => {
    e.stopPropagation();
    const on = box.classList.toggle("open");
    trigger.setAttribute("aria-expanded", String(on));
    if (on) syncRole();
  });
  document.addEventListener("click", () => box.classList.remove("open"));
  box.querySelector('[data-act="mine"]').addEventListener("click", openMine);
  box.querySelector('[data-act="out"]').addEventListener("click", () => sb.auth.signOut());

  login.parentElement.insertBefore(box, login);

  if (menu) {
    const frag = document.createElement("div");
    frag.dataset.acctMobile = "1";
    frag.style.cssText = "display:flex;flex-direction:column;gap:14px;align-items:center";
    const mine = document.createElement("a");
    mine.href = "#";
    mine.className = "btn btn-outline";
    mine.textContent = "Миний захиалга";
    mine.addEventListener("click", (e) => {
      e.preventDefault();
      if (typeof toggleMenu === "function") toggleMenu();
      openMine();
    });
    frag.appendChild(mine);
    if (window.cryoAuth.isEmployee()) {
      const ad = document.createElement("a");
      ad.href = "admin.html";
      ad.className = "btn btn-outline";
      ad.textContent = profile?.role === "staff" ? "Ажилтны самбар" : "Админ самбар";
      frag.appendChild(ad);
    }
    const out = document.createElement("a");
    out.href = "#";
    out.className = "btn btn-outline";
    out.textContent = "Гарах";
    out.addEventListener("click", (e) => {
      e.preventDefault();
      sb.auth.signOut();
      if (typeof toggleMenu === "function") toggleMenu();
    });
    frag.appendChild(out);
    menu.appendChild(frag);

    const mLogin = menu.querySelector('a[href="admin.html"].btn:not([data-acct-mobile] *)');
    if (mLogin && mLogin.textContent.includes("Админ нэвтрэх")) mLogin.style.display = "none";
  }
}

/* ══════════════════════════════════════════════════════════════
   AUTH MODAL
   ══════════════════════════════════════════════════════════════ */
let authMode = "signin";

function openAuth(mode, lead) {
  authMode = mode || "signin";
  setMode(authMode);
  $("authLead").textContent = lead || "Цаг захиалахын тулд бүртгэлдээ нэвтэрнэ үү.";
  $("authNote").innerHTML = "";
  $("authOverlay").classList.add("open");
  document.body.style.overflow = "hidden";
}
function closeAuth() {
  $("authOverlay").classList.remove("open");
  document.body.style.overflow = "";
}
function setMode(m) {
  authMode = m;
  document.querySelectorAll("[data-auth-mode]").forEach((b) =>
    b.classList.toggle("on", b.dataset.authMode === m),
  );
  $("cNameWrap").style.display = m === "signup" ? "" : "none";
  $("authTitle").textContent = m === "signup" ? "Бүртгүүлэх" : "Нэвтрэх";
  $("cAuthBtn").textContent = m === "signup" ? "Бүртгүүлэх" : "Нэвтрэх";
  $("c_pass").setAttribute("autocomplete", m === "signup" ? "new-password" : "current-password");
  resetPasswordVisibility("c_pass", "c_pass_toggle");
}
function note(kind, text) {
  $("authNote").innerHTML = "";
  const d = document.createElement("div");
  d.className = "auth-note " + kind;
  d.textContent = text;
  $("authNote").appendChild(d);
}

function wireAuth() {
  wirePasswordVisibility("c_pass", "c_pass_toggle");
  $("authOverlay").addEventListener("click", (e) => {
    if (e.target.id === "authOverlay" || e.target.hasAttribute("data-close-auth")) closeAuth();
  });
  $("myOverlay").addEventListener("click", (e) => {
    if (e.target.id === "myOverlay" || e.target.hasAttribute("data-close-my")) {
      $("myOverlay").classList.remove("open");
      document.body.style.overflow = "";
    }
  });
  document.querySelectorAll("[data-auth-mode]").forEach((b) =>
    b.addEventListener("click", () => {
      setMode(b.dataset.authMode);
      $("authNote").innerHTML = "";
    }),
  );
  document.querySelectorAll("[data-social-provider]").forEach((button) => {
    button.addEventListener("click", async () => {
      const provider = button.dataset.socialProvider;
      button.disabled = true;
      localStorage.setItem("cryo-social-source", provider);
      const redirectTo = `${window.location.origin}${window.location.pathname}`;
      const { error } = await sb.auth.signInWithOAuth({ provider, options: { redirectTo } });
      button.disabled = false;
      if (error) note("err", "Facebook нэвтрэлт одоогоор ажиллахгүй байна. И-мэйлээр нэвтэрнэ үү.");
    });
  });

  $("cAuthForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = $("cAuthBtn");
    const email = $("c_email").value.trim();
    const password = $("c_pass").value;
    btn.disabled = true;

    if (authMode === "signup") {
      const { error } = await sb.auth.signUp({
        email,
        password,
        options: { data: { full_name: $("c_name").value.trim() } },
      });
      btn.disabled = false;
      if (error) return note("err", authError(error));
      note("ok", "Бүртгэл үүслээ. И-мэйл баталгаажуулалт шаардвал шуудангаа шалгана уу.");
      return;
    }

    const { error } = await sb.auth.signInWithPassword({ email, password });
    btn.disabled = false;
    if (error) return note("err", authError(error));
    closeAuth();
  });

  const navLogin = document.querySelector(".nav-login");
  if (navLogin) {
    navLogin.setAttribute("href", "#");
    navLogin.addEventListener("click", (e) => {
      e.preventDefault();
      openAuth("signin", "Бүртгэлдээ нэвтэрч, цагаа захиална уу.");
    });
  }
  document.querySelectorAll('#mobileMenu a[href="admin.html"]').forEach((a) => {
    a.textContent = "Нэвтрэх / Бүртгүүлэх";
    a.setAttribute("href", "#");
    a.addEventListener("click", (e) => {
      e.preventDefault();
      if (typeof toggleMenu === "function") toggleMenu();
      openAuth("signin");
    });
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
   MY BOOKINGS
   ══════════════════════════════════════════════════════════════ */
async function openMine() {
  const ident=session?.user?.id;if(!ident)return;
  $("myOverlay").classList.add("open");
  document.body.style.overflow = "hidden";
  const list = $("myList");
  list.innerHTML = '<p class="auth-lead">Уншиж байна…</p>';

  const { data, error } = await sb
    .from("bookings")
    .select("id,ref,booked_date,booked_time,status,amount,booking_kind")
    .eq("user_id",ident)
    .order("created_at", { ascending: false }).limit(100);
  if(session?.user?.id!==ident||!$("myOverlay").classList.contains("open"))return;

  if (error) {
    list.innerHTML = "";
    const d = document.createElement("div");
    d.className = "auth-note err";
    d.textContent = authError(error);
    list.appendChild(d);
    return;
  }
  $("myLead").textContent = session.user.email;

  if (!data.length) {
    list.innerHTML =
      '<p class="auth-lead" style="padding:22px 0">Одоогоор захиалга алга байна.</p>';
    return;
  }

  let claimById=new Map();
  if(window.CRYO_ENABLE_VISIT_MONEY===true){
    const tracked=await sb.rpc('cryo_my_visit_money',{p_ids:data.map(x=>x.id)});
    if(session?.user?.id!==ident||!$("myOverlay").classList.contains("open"))return;
    if(!tracked?.error && Array.isArray(tracked?.data)) claimById=new Map(tracked.data.map(x=>[Number(x.booking_id),x]));
  }
  list.innerHTML = "";
  data.forEach((b) => {
    const row = document.createElement("div");
    row.className = "my-row";
    const left = document.createElement("div");
    const ref = document.createElement("div");
    ref.className = "my-ref";
    ref.textContent = b.ref;
    const when = document.createElement("div");
    when.className = "my-when";
    when.textContent = (b.booked_date || "—") + " · " + (b.booked_time || "—");
    left.append(ref, when);

    const right = document.createElement("div");
    right.style.cssText = "text-align:right;display:flex;flex-direction:column;gap:8px;align-items:flex-end";
    const pill = document.createElement("span");
    pill.className = "my-pill st-" + b.status;
    pill.textContent = STATUS_MN[b.status] || b.status;
    const amt = document.createElement("div");
    amt.className = "my-amt";
    amt.textContent = b.booking_kind==="package" ? "Багцын эрхээр" : money(b.amount);
    right.append(pill, amt);
    const paid=claimById.get(Number(b.id));
    if(paid){
      const pay=document.createElement('span');pay.className='auth-lead';
      pay.textContent=Number(paid.open_amount)===0?'Төлөлт бүртгэгдсэн':paid.payer_type==='organization'?'Байгууллагын тооцоо хүлээгдэж байна':'Үлдэгдэл '+money(paid.open_amount);
      right.append(pay);
    }

    if (b.status === "pending") {
      const cancel = document.createElement("button");
      cancel.className = "btn-ghost";
      cancel.style.margin = "0";
      cancel.textContent = "Цуцлах";
      cancel.addEventListener("click", async () => {
        if (!confirm(publicText("Энэ захиалгыг цуцлах уу?"))) return;
        cancel.disabled = true;
        const { error: e2 } = await sb
          .from("bookings")
          .update({ status: "cancelled" })
          .eq("id", b.id);
        if (e2) {
          alert(publicText("Цуцалж чадсангүй. Түр хүлээгээд дахин оролдоно уу."));
          cancel.disabled = false;
          return;
        }
        openMine();
      });
      right.appendChild(cancel);
    }

    row.append(left, right);
    list.appendChild(row);
  });
}

/* ══════════════════════════════════════════════════════════════
   BOOT
   ══════════════════════════════════════════════════════════════ */
/* the role can change from the dashboard or the SQL editor while this
   tab stays open, so re-read it rather than trusting the first load */
async function syncRole() {
  if (!session) return;
  const { data: p } = await sb
    .from("profiles")
    .select("id,email,full_name,role")
    .eq("id", session.user.id)
    .maybeSingle();
  if (!p) return;
  const changed = !profile || p.role !== profile.role || p.full_name !== profile.full_name || p.email !== profile.email;
  profile = p;
  if (changed) {
    const wasOpen = !!document.querySelector(".nav-account.open");
    renderNav();
    if (wasOpen) {
      const box = document.querySelector(".nav-account");
      if (box) box.classList.add("open");
    }
  }
}

async function refresh() {
  const { data } = await sb.auth.getSession();
  session = data.session;
  profile = null;
  if (session) {
    const { data: p } = await sb
      .from("profiles")
      .select("id,email,full_name,role")
      .eq("id", session.user.id)
      .maybeSingle();
    profile = p || { id: session.user.id, email: session.user.email, role: "customer" };
  }
  renderNav();
  if (session && afterLogin) {
    const fn = afterLogin;
    afterLogin = null;
    closeAuth();
    setTimeout(fn, 120);
  }
}

(function boot() {
  if (!sb) return; // no Supabase yet: the site works exactly as before
  injectMarkup();
  wireAuth();
  sb.auth.onAuthStateChange(() => refresh());
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) syncRole();
  });
  window.addEventListener("pageshow", () => syncRole());
  refresh().then(() => {
    const source = new URLSearchParams(window.location.search).get("source") || new URLSearchParams(window.location.search).get("utm_source");
    if (!session && String(source || "").toLowerCase() === "facebook") {
      openAuth("signup", `${source}-аар хурдан бүртгүүлээд цаг захиална уу.`);
    }
  });
})();
