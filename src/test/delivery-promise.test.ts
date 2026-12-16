import fs from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

const walk = (entry: string): string[] =>
  fs.statSync(entry).isDirectory()
    ? fs.readdirSync(entry).flatMap((name) => walk(path.join(entry, name)))
    : [entry];

it("promises delivery in 1–2 business days everywhere", () => {
  const stale = /Monday–Wednesday|same-day|overnight courier|[123]–[35] business days across|[12]–[35] business days<\/td>|1–3 business days|1–5 business days/i;
  const files = ["src/components", "src/pages", "src/lib", "index.html", "public/llms.txt", "supabase/functions/eft-create-order"].flatMap(walk);
  expect(files.filter((file) => stale.test(fs.readFileSync(file, "utf8")))).toEqual([]);
  expect(fs.readFileSync("src/pages/CheckoutPage.tsx", "utf8")).toContain("1–2 business days once your payment clears");
});
