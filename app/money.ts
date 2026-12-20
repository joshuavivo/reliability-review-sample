// Money helpers. Prices are stored as dollars (double precision).
export function lineTotal(price: number, qty: number): number {
  return price * qty;
}

// The payment provider wants whole cents.
export function toCents(dollars: number): number {
  return Math.floor(dollars * 100);
}
