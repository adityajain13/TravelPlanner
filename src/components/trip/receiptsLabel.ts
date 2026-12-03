import { formatMoney } from "../../lib/fx";
import type { TripState } from "../../lib/trips";

/**
 * "¥2,340 · 2 receipts" on a stop's card, or a booking's (by: "res"; several ids = one booking's
 * copies). Nothing when none are linked.
 */
export function receiptsLabel(expenses: TripState["expenses"], id: string | string[], by: "item" | "res" = "item") {
  const ids = new Set(Array.isArray(id) ? id : [id]);
  const rs = expenses.filter((e) => e.kind === "receipt" && ids.has((by === "item" ? e.itemId : e.resId) ?? ""));
  if (!rs.length) return undefined;
  const cur = rs[0].currency;
  const sum = rs.every((e) => e.currency === cur) ? formatMoney(rs.reduce((a, e) => a + e.amount, 0), cur) : `${rs.length} receipts`;
  return rs.length > 1 && !sum.endsWith("receipts") ? `${sum} · ${rs.length} receipts` : sum;
}
