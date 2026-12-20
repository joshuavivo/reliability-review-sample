// Money helpers. Everything is whole cents (integers); there is no float in a money path.
export function lineTotalCents(priceCents: number, qty: number): number {
  return priceCents * qty;
}

// Identifiers that come from a request: a positive whole number that is safe to compare and store.
export function isId(n: unknown): n is number {
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 1;
}

export const KEY_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
