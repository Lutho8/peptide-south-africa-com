/** South African mobile in domestic or international display format. */
export function normalizeMobile(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 32) return null;
  const compact = value.replace(/[ ()-]/g, "");
  const match = /^(?:0|\+27)([6-8]\d{8})$/.exec(compact);
  return match ? "+27" + match[1] : null;
}
