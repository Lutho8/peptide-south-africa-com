export type Sale = {
  id: string;
  public_ref: string;
  customer_name: string | null;
  customer_email: string | null;
  user_id: string | null;
  paid_at: string;
  total: number;
};
type Expense = { date: string; category: string; amount: number };
type Reversal = { order_ref: string; amount: number };

export function salesSummary(
  orders: Sale[],
  expenses: Expense[],
  reversals: Reversal[],
  since: string,
) {
  const customers = new Map<
    string,
    { name: string; orders: number; net: number }
  >();
  const refunds = new Map<string, number>();
  for (const row of reversals)
    refunds.set(
      row.order_ref,
      (refunds.get(row.order_ref) ?? 0) + Number(row.amount),
    );
  let gross = 0,
    returned = 0,
    count = 0,
    unidentified = 0;
  for (const order of orders) {
    const amount = Number(order.total);
    const refund =
      (refunds.get(order.public_ref) ?? 0) + (refunds.get(order.id) ?? 0);
    const key = order.customer_email?.trim().toLowerCase() || order.user_id;
    if (key) {
      const row = customers.get(key) ?? {
        name: order.customer_name?.trim() || key,
        orders: 0,
        net: 0,
      };
      row.orders++;
      row.net += amount - refund;
      customers.set(key, row);
    } else unidentified++;
    const day = new Date(Date.parse(order.paid_at) + 7200000)
      .toISOString()
      .slice(0, 10);
    if (day < since) continue;
    gross += amount;
    returned += refund;
    count++;
  }
  function expense(category: string) {
    const rows = expenses.filter(
      (e) => e.category === category && e.date >= since,
    );
    return rows.length ? rows.reduce((a, e) => a + Number(e.amount), 0) : null;
  }
  const cogs = expense("cogs"),
    marketing = expense("ads");
  const ranked = [...customers.values()].sort(
    (a, b) =>
      b.net - a.net || b.orders - a.orders || a.name.localeCompare(b.name),
  );
  return {
    gross,
    returned,
    count,
    net: gross - returned,
    aov: count ? (gross - returned) / count : null,
    cogs,
    marketing,
    knownContribution:
      cogs !== null && marketing !== null
        ? gross - returned - cogs - marketing
        : null,
    customers: ranked.length,
    unidentified,
    clv: ranked.length
      ? ranked.reduce((a, r) => a + r.net, 0) / ranked.length
      : null,
    top: ranked.slice(0, 10),
    since,
    asOf: new Date().toISOString(),
  };
}
