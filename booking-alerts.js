/* ══════════════════════════════════════════════════════════════
   Tell the desk when a customer books on the website.

   Bookings already arrive live, but a new one from the site only showed
   up as one more row. Now the desk gets a notice with who, what and
   when, a short chime, a count on the "Өнөөдөр, захиалга" menu item and
   in the tab title until someone opens that screen.
   Website bookings are the ones a signed-in customer made (user_id) and
   no staff member entered (staff_id).
   ══════════════════════════════════════════════════════════════ */

/* pure: the website bookings in `after` that were not in `before`, one per booking group */
export function newWebBookings(before, after) {
  const known = new Set((before || []).map((b) => String(b.id)));
  const seen = new Set();
  return (after || []).filter((b) => {
    const web = b.source ? b.source === "web" : b.user_id != null && b.staff_id == null;
    if (known.has(String(b.id)) || !web || b.status === "cancelled") return false;
    const group = String(b.booking_group || b.ref || b.id);
    if (seen.has(group)) return false;
    seen.add(group);
    return true;
  });
}

let unseen = 0;
let baseTitle = "";

function chime() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    [880, 1175].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, ctx.currentTime + i * 0.18);
      gain.gain.exponentialRampToValueAtTime(0.18, ctx.currentTime + i * 0.18 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + i * 0.18 + 0.32);
      osc.connect(gain).connect(ctx.destination);
      osc.start(ctx.currentTime + i * 0.18);
      osc.stop(ctx.currentTime + i * 0.18 + 0.35);
    });
    setTimeout(() => ctx.close?.(), 1200);
  } catch {}
}

function paint() {
  const nav = document.getElementById("navBookings");
  if (nav) {
    let badge = nav.querySelector(".nav-badge");
    if (!badge && unseen) {
      badge = document.createElement("span");
      badge.className = "nav-badge";
      nav.appendChild(badge);
    }
    if (badge) {
      badge.textContent = unseen ? String(unseen) : "";
      badge.hidden = !unseen;
      badge.setAttribute("aria-label", unseen ? `${unseen} шинэ захиалга` : "");
    }
  }
  if (!baseTitle) baseTitle = document.title.replace(/^\(\d+\)\s*/, "");
  document.title = unseen ? `(${unseen}) ${baseTitle}` : baseTitle;
}

export function announceWebBookings(fresh, { notify, onBookingsScreen }) {
  if (!fresh.length) return;
  fresh.forEach((b) => {
    const when = [b.booked_date, String(b.booked_time || "").slice(0, 5)].filter(Boolean).join(" ");
    notify(`Сайтаас шинэ захиалга: ${b.customer_name || "—"} · ${b.service || ""}${when ? " · " + when : ""}`, "ok");
  });
  chime();
  if (!onBookingsScreen()) {
    unseen += fresh.length;
    paint();
  }
}

export function clearWebBookingBadge() {
  if (!unseen) return;
  unseen = 0;
  paint();
}
