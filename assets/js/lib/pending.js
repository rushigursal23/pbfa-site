/* =========================================================
   Orders started on this device. Saved BEFORE Razorpay opens, so a
   visitor who pays and then leaves the page (UPI app, back button,
   closed tab) still gets the result when they come back.
   The token is a private code from the server for that one order.
   ========================================================= */
const KEY = "pbfa-pending-orders";
const KEEP_MS = 7 * 24 * 3600 * 1000;

const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch { return []; } };
const write = (list) => { try { localStorage.setItem(KEY, JSON.stringify(list.slice(0, 20))); } catch { /* private browsing */ } };

export function addPending(kind, order_id, token) {
  if (order_id && token) write([{ kind, order_id, token, at: Date.now() }, ...read().filter((p) => p.order_id !== order_id)]);
}
export const dropPending = (order_id) => write(read().filter((p) => p.order_id !== order_id));
/** Paid orders are kept; unpaid ones are forgotten after a week. */
export const markPaid = (order_id) => write(read().map((p) => (p.order_id === order_id ? { ...p, paid: true } : p)));
export const listPending = (kind) => read().filter((p) => p.kind === kind && (p.paid || Date.now() - p.at < KEEP_MS));
