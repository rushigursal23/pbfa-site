/* Owner only: ask Razorpay about registrations that still say "Not paid".
   The server decides (Edge Function "membership-payment", action "recheck"). */
export async function callPayments(sb, body) {
  const { data, error } = await sb.functions.invoke("membership-payment", { body });
  if (!error) return data;
  const code = (await error.context?.json?.().catch(() => null))?.error;
  throw new Error(code === "action" ? "Please update the membership-payment function in Supabase first."
    : code === "owner" ? "Permission denied. Please sign out and sign in again with your 2-step code."
    : code === "not_valid" ? "This pass is not valid." : "Could not reach the payment server. Please try again.");
}

export const isUnpaid = (r) => ["created", "failed"].includes(r.payment_status);

/** Checks every unpaid row, 20 at a time. Returns { paid: [ids], checked, errors }. */
export async function recheckPayments(sb, table, rows, onProgress) {
  const ids = rows.filter((r) => isUnpaid(r) && r.razorpay_order_id).map((r) => r.id);
  const total = { paid: [], checked: 0, errors: 0 };
  for (let i = 0; i < ids.length; i += 20) {
    onProgress(`Checking ${Math.min(i + 20, ids.length)} of ${ids.length}…`);
    const r = await callPayments(sb, { action: "recheck", table, ids: ids.slice(i, i + 20) });
    total.paid.push(...r.paid); total.checked += r.checked; total.errors += r.errors;
  }
  return total;
}

export function recheckSummary({ paid, errors }) {
  return (paid.length ? `${paid.length} paid ${paid.length === 1 ? "registration" : "registrations"} found and corrected.` : "No missed payments found.")
    + (errors ? ` ${errors} could not be checked – please press the button again.` : "");
}
