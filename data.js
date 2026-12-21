/* ══════════════════════════════════════════════════════════════
   °CRYO Mongolia — public ↔ Supabase bridge
   · pushes bookings and contact requests into the admin dashboard
   · pulls live prices so admin edits appear on the site
   The site degrades gracefully: with no Supabase key everything
   keeps working against the static markup.
   ══════════════════════════════════════════════════════════════ */

import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";

const CFG = window.CRYO_SUPABASE || {};
const sb = CFG.url && CFG.anonKey ? createClient(CFG.url, CFG.anonKey) : null;

const money = (n) => Number(n || 0).toLocaleString("en-US");

window.cryoData = {
  ready: !!sb,

  async getBookableServices() {
    if (!sb) return { data: [] };
    return sb.from("services")
      .select("*")
      .eq("active", true)
      .neq("category", "legacy-import")
      .order("sort", { ascending: true });
  },

  async getWebCategories() {
    if (!sb) return { data: [] };
    return sb.from("web_booking_categories").select("key,label,description,service_slug,deposit,sort").eq("active", true).order("sort", { ascending: true });
  },

  /* website booking + QPay deposit, through the web-booking Edge Function → { data } or { error, status } */
  async webBooking(body) {
    if (!sb) return { error: "Захиалгын системтэй холбогдож чадсангүй" };
    try {
      const res = await fetch(`${CFG.url}/functions/v1/web-booking`, {
        method: "POST",
        headers: { "content-type": "application/json", apikey: CFG.anonKey, authorization: `Bearer ${CFG.anonKey}` },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return { error: data.error || "Алдаа гарлаа. Дахин оролдоно уу.", status: res.status };
      return { data };
    } catch {
      return { error: "Интернэт холболтоо шалгаад дахин оролдоно уу." };
    }
  },

  async getBookingBlocks(serviceId, dateKey) {
    if (!sb) return { data: [] };
    const from = `${dateKey}T00:00:00+08:00`;
    const to = `${dateKey}T23:59:59+08:00`;
    return sb.from("booking_blocks")
      .select("service_id,starts_at,ends_at,blocked_until,status")
      .eq("service_id", serviceId)
      .gte("starts_at", from)
      .lte("starts_at", to);
  },

  subscribeAvailability(callback) {
    if (!sb) return () => {};
    const channel = sb.channel("public-booking-availability")
      .on("postgres_changes", { event: "*", schema: "public", table: "booking_blocks" }, callback)
      .subscribe();
    return () => sb.removeChannel(channel);
  },

  async saveBooking(row) {
    if (!sb) return { skipped: true };
    try {
      return await sb.from("bookings").insert(row).select("id,ref").single();
    } catch (e) {
      return { error: e };
    }
  },

  async saveBookings(rows) {
    if (!sb) return { skipped: true };
    if (!Array.isArray(rows) || !rows.length) return { error: new Error("Захиалгын үйлчилгээ сонгоогүй") };
    const user=rows[0]?.user_id, group=rows[0]?.booking_group;
    if(!user||!group||rows.some(x=>x.user_id!==user||x.booking_group!==group)) return {error:new Error("Захиалахын тулд нэвтэрнэ үү")};
    let attempted;
    try { attempted=await sb.from("bookings").insert(rows).select("id,ref,booking_group"); }
    catch(error){attempted={error};}
    if(!attempted?.error && attempted?.data?.length===rows.length &&
      rows.every(w=>attempted.data.some(x=>x.ref===w.ref&&x.booking_group===group))) return attempted;
    // A timed-out response may have committed. Only recover one's own exact request.
    try{
      const read=await sb.from("bookings").select("id,ref,booking_group,user_id,service_id,starts_at,status,booking_kind")
        .eq("user_id",user).eq("booking_group",group);
      if(!read.error&&read.data?.length===rows.length&&rows.every(w=>read.data.some(x=>
        x.ref===w.ref&&x.user_id===user&&x.booking_group===group&&x.status!=='cancelled'&&x.booking_kind===w.booking_kind
        &&Number(x.service_id)===Number(w.service_id)&&Date.parse(x.starts_at)===Date.parse(w.starts_at)))) return {data:read.data,recovered:true};
      if(!read.error&&read.data?.length) return {error:{code:"BOOKING_REVIEW",message:"Хүсэлтийн дугаараар өмнөх захиалгаа шалгана уу."}};
    }catch{}
    return {error:attempted?.error||{code:"BOOKING_UNKNOWN",message:"Хадгалалт баталгаажаагүй"}};
  },

  async saveMessage(row) {
    if (!sb) return { skipped: true };
    try {
      return await sb.from("contact_messages").insert(row);
    } catch (e) {
      return { error: e };
    }
  },
};

/* ── live prices ──────────────────────────────────────────────── */
(async function syncPrices() {
  if (!sb) return;

  const [svcRes, pkgRes] = await Promise.all([
    sb.from("services").select("slug,duration,price,active"),
    sb.from("packages").select("slug,old_price,price,period,active"),
  ]);

  (svcRes.data || []).forEach((s) => {
    document.querySelectorAll(`[data-svc="${CSS.escape(s.slug)}"]`).forEach((el) => {
      if (!s.active) {
        el.style.display = "none";
        return;
      }
      const amt = el.querySelector(".rate-amt");
      if (amt) amt.innerHTML = `<span>₮</span>${money(s.price)}`;

      const card = el.querySelector(".card-price");
      if (card) card.innerHTML = `<small>₮</small>${money(s.price)}`;

      const dur = el.querySelector(".rate-dur, .card-dur");
      if (dur && s.duration) dur.textContent = s.duration;
    });
  });

  (pkgRes.data || []).forEach((p) => {
    document.querySelectorAll(`[data-pkg="${CSS.escape(p.slug)}"]`).forEach((el) => {
      if (!p.active) {
        el.style.display = "none";
        return;
      }
      const old = el.querySelector(".pack-old, .io-old");
      if (old) old.textContent = "₮" + money(p.old_price);

      const now = el.querySelector(".pack-new, .io-new");
      if (now) now.innerHTML = `<span>₮</span>${money(p.price)}`;

      const per = el.querySelector(".pack-period");
      if (per && p.period) per.textContent = p.period;

      const save = el.querySelector(".io-save");
      if (save && p.old_price > 0 && p.price > 0) {
        const pct = Math.round((1 - p.price / p.old_price) * 100);
        if (pct > 0) save.textContent = pct + "% хөнгөлөлт";
      }
    });
  });
})();
