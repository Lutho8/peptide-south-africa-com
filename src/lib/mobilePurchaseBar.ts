/** Pages with a fixed purchase bar on small screens; floating UI must sit above it. */
const PAGES = ["/", "/cart", "/quiz", "/dusk", "/build-your-stack"];

export function hasMobilePurchaseBar(pathname: string): boolean {
  const path = pathname.replace(/\/+$/, "") || "/";
  return PAGES.includes(path) || path.startsWith("/product/");
}
