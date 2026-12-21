/* The assistant's AI fallback, on the admin page side.

   When the rule-based assistant cannot read a line, the line goes to the
   «staff-assistant-ai» Edge Function, which returns it rewritten as the
   assistant's own commands. Those commands then run through the normal
   handlers, so every save still waits for the employee's confirmation.

   If the function is not deployed, or answers that it is not set up, the
   fallback switches itself off for the rest of the session and the
   assistant behaves exactly as before. */

const FUNCTION = "staff-assistant-ai";
let disabled = false;

export const aiAvailable = () => !disabled;
export function resetAi() { disabled = false; }

/* only what the model needs: the example commands, service and staff names */
export function aiPayload(text, { examples = [], services = [], staff = [], today = null } = {}) {
  return {
    text: String(text || "").trim(),
    today,
    examples,
    services: services.map((service) => service?.name || service).filter(Boolean),
    staff: staff.map((person) => person?.full_name || person?.name || person).filter(Boolean),
  };
}

/* returns { commands, reply } or { error }; never throws */
export async function askAi(sb, payload) {
  if (disabled || !sb?.functions?.invoke) return { error: "off" };
  try {
    const { data, error } = await sb.functions.invoke(FUNCTION, { body: payload });
    if (error) {
      const status = error.context?.status ?? error.status;
      let message = "";
      try { message = (await error.context?.json?.())?.error || ""; } catch { /* body was not JSON */ }
      /* not deployed, or deployed without a key: stop asking this session */
      if (status === 404 || (status === 500 && /тохируулаагүй|AI_PROVIDER/.test(message))) {
        disabled = true;
        return { error: "off" };
      }
      return { error: message || "AI-тай холбогдож чадсангүй." };
    }
    const commands = Array.isArray(data?.commands) ? data.commands.filter((line) => typeof line === "string" && line.trim()).slice(0, 3) : [];
    return { commands, reply: typeof data?.reply === "string" ? data.reply : "" };
  } catch {
    return { error: "AI-тай холбогдож чадсангүй." };
  }
}
