import { createClient } from "@supabase/supabase-js";
export const config = { runtime: "edge" };
export default async function handler(request: Request) {
  const reply = (value: unknown, status = 200) =>
    Response.json(value, {
      status,
      headers: { "Cache-Control": "private, no-store" },
    });
  if (request.method !== "GET")
    return reply({ error: "Method not allowed" }, 405);
  const token = request.headers
    .get("authorization")
    ?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token) return reply({ error: "Please sign in" }, 401);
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
    const records: unknown[] = [];
    for (let offset = 0; ; offset += 500) {
      const { data, error } = await db
        .from("orders")
        .select(
          "id,user_id,customer_name,customer_email,status,paid_at,total,order_items",
        )
        .eq("currency", "ZAR")
        .order("id")
        .range(offset, offset + 499);
      if (error || !data) throw error;
      records.push(...data);
      if (data.length < 500) break;
    }
    return reply({ orders: records, asOf: new Date().toISOString() });
  } catch {
    return reply({ error: "Store orders unavailable. Retry." }, 503);
  }
}
