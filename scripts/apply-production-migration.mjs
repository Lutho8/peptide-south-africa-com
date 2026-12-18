import { readFile } from "node:fs/promises";
import postgres from "postgres";

if (process.env.VERCEL_ENV !== "production") {
  console.log("Production migration skipped outside Vercel production.");
  process.exit(0);
}

const databaseUrl = process.env.POSTGRES_URL_NON_POOLING || process.env.POSTGRES_URL;
if (!databaseUrl) throw new Error("Production database URL is not configured.");

// 20260827150000 predates the psa_orders.order_id (varchar) -> orders.id (uuid)
// cast. Replaying it alone on every build reverted the settlement trigger and
// made every EFT settlement fail with "operator does not exist: uuid = character
// varying". Always re-apply the cast fix in the same transaction, after it.
const migrationFiles = [
  "20260827150000_pricing_analytics_events.sql",
  "20260912213000_fix_eft_settlement_order_id_cast.sql",
];
const migrations = await Promise.all(
  migrationFiles.map((file) =>
    readFile(new URL(`../supabase/migrations/${file}`, import.meta.url), "utf8"),
  ),
);
const sql = postgres(databaseUrl, {
  ssl: "require",
  max: 1,
  prepare: false,
  connect_timeout: 15,
  idle_timeout: 2,
});

try {
  await sql.begin(async (transaction) => {
    for (const migration of migrations) await transaction.unsafe(migration);
  });
  console.log(`Applied production migrations: ${migrationFiles.join(", ")}.`);
} finally {
  await sql.end({ timeout: 5 });
}
