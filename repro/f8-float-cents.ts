// F8: prices are floats, converted to cents with Math.floor(dollars * 100).
import { setup, say, verdict, LABEL } from './lib.ts';
const t = await setup('f8');
say(`target: ${LABEL}`);

const want: Record<string, number> = { mug: 1999, sticker: 29, poster: 2000 }; // true prices in cents
let wrong = 0;
for (const sku of Object.keys(want)) {
  const before = t.provider.state.charges.length;
  await t.req('POST', '/orders', { customer_id: 1, sku, qty: 1, idempotency_key: `k-${sku}` });
  const charged = t.provider.state.charges[before]?.amount_cents;
  const mark = charged === want[sku] ? 'ok' : 'WRONG';
  if (charged !== want[sku]) wrong++;
  say(`${sku}: price is ${want[sku]} cents, customer was charged ${charged} cents  [${mark}]`);
}
// Same expression the app uses (app/orders.ts, app/money.ts), over every price from $0.01 to $99.99, qty 1..3.
let bad = 0, total = 0;
for (let p = 1; p <= 9999; p++) for (let q = 1; q <= 3; q++) {
  total++;
  if (Math.floor((p / 100) * q * 100) !== p * q) bad++;
}
say(`the old float expression Math.floor(price * qty * 100) (arithmetic only, not used by the fixed app), over ${total} price/qty pairs: ${bad} give the wrong cent count`);
verdict(wrong > 0);
await t.close();
