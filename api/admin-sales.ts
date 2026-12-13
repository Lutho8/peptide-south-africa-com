import { createClient } from "@supabase/supabase-js";
import { salesSummary } from "./_shared/salesSummary.js";

export const config = { runtime: "edge" };

async function allRows<T>(
  load: (
    from: number,
    to: number,
  ) => PromiseLike<{ data: T[] | null; error: unknown }>,
) {
  const rows: T[] = [];
  for (let from = 0; ; from += 500) {
    const { data, error } = await load(from, from + 499);
    if (error || !data) throw new Error("Ledger unavailable");
    rows.push(...data);
    if (data.length < 500) return rows;
  }
}

export default async function handler(request: Request) {
  const reply = (body: unknown, status = 200) =>
    Response.json(body, {
      status,
      headers: { "Cache-Control": "private, no-store" },
    });
  if (request.method !== "GET")
    return reply({ error: "Method not allowed" }, 405);
  const token = request.headers
    .get("Authorization")
    ?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token) return reply({ error: "Please sign in" }, 401);
  const period = new URL(request.url).searchParams.get("period") ?? "30";
  if (!["30", "90", "all"].includes(period))
    return reply({ error: "Invalid period" }, 400);
  try {
    const db = createClient(
      process.env.SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!,
      { auth: { persistSession: false } },
    );
    const {
      data: { user },
    } = await db.auth.getUser(token);
    if (!user) return reply({ error: "Please sign in" }, 401);
    const role = await db.rpc("has_role", {
      _user_id: user.id,
      _role: "admin",
    });
    if (role.error) throw role.error;
    if (role.data !== true)
      return reply({ error: "Administrator access required" }, 403);
    const since =
      period === "all"
        ? ""
        : new Date(Date.now() + 7200000 - (Number(period) - 1) * 86400000)
            .toISOString()
            .slice(0, 10);
    const [orders, expenses, reversals] = await Promise.all([
      allRows((a, b) =>
        db
          .from("orders")
          .select(
            "id,public_ref,customer_name,customer_email,user_id,paid_at,total",
          )
          .eq("currency", "ZAR")
          .not("paid_at", "is", null)
          .order("id")
          .range(a, b),
      ),
      allRows((a, b) =>
        db
          .from("expenses")
          .select("date,category,amount")
          .in("category", ["ads", "cogs"])
          .order("id")
          .range(a, b),
      ),
      allRows((a, b) =>
        db
          .from("refunds_chargebacks")
          .select("order_ref,amount")
          .in("status", ["refunded", "lost"])
          .order("id")
          .range(a, b),
      ),
    ]);
    return reply(salesSummary(orders, expenses, reversals, since));
  } catch {
    return reply(
      { error: "Sales records could not be loaded. Please retry." },
      503,
    );
  }
}
