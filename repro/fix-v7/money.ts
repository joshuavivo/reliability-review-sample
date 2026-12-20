// Money helpers. Everything is whole cents (integers); there is no float in a money path.
export function lineTotalCents(priceCents: number, qty: number): number {
  return priceCents * qty;
}
