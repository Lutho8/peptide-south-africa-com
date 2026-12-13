import {
  CATALOG_VERSION,
  LIVE_CATALOG,
  BAC_SLUG,
} from "../supabase/functions/_shared/catalog-release.ts";
import { packPrice, PRICING } from "../supabase/functions/_shared/pricing.ts";
export const config = { runtime: "edge" };
export default function handler(request: Request) {
  if (request.method !== "GET")
    return Response.json({ error: "Method not allowed" }, { status: 405 });
  return Response.json(
    {
      version: CATALOG_VERSION,
      asOf: new Date().toISOString(),
      currency: "ZAR",
      shipping: PRICING.shipping,
      products: Object.entries(LIVE_CATALOG).map(([slug, item]) => ({
        slug,
        name: item.name,
        sku: item.sku,
        strength: item.strength,
        url: "https://www.peptide-south-africa.com/product/" + slug,
        packs: (slug === BAC_SLUG ? [1] : [1, 3, 5]).map((quantity) => ({
          quantity,
          totalZar: packPrice(slug, quantity as 1 | 3 | 5),
        })),
      })),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
