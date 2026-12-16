/**
 * South African mobile in domestic or international format. Tolerates the
 * spacing, punctuation and invisible characters phones add on autofill/paste.
 */
export function normalizeMobile(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 40) return null;
  const compact = value.replace(/[\s().\-\u2010-\u2015\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g, "");
  const match = /^(?:0|(?:\+|00)?270?)([6-8]\d{8})$/.exec(compact);
  return match ? "+27" + match[1] : null;
}
