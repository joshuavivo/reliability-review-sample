// F7: the order endpoint trusts the quantity it is given: zero, negative, fractional and huge values reach the card charge.
import { setup, say, verdict, LABEL } from './lib.ts';
const t = await setup('f7');
say(`target: ${LABEL}`);

let bad = 0;
const control = await t.req('POST', '/orders', { customer_id: 1, sku: 'poster', qty: 1, idempotency_key: 'k-control' });
say(`control: qty 1 -> HTTP ${control.status}`);
let reachedRule = 0;
let i = 0;
for (const qty of [-1, 0, 1.5, 3_000_000_000]) {
  const before = t.provider.state.charges.length;
  const r = await t.req('POST', '/orders', { customer_id: 1, sku: 'poster', qty, idempotency_key: `k-qty-${++i}` });
  const charged = t.provider.state.charges.slice(before).map((c: any) => c.amount_cents);
  const orderSaved = r.status === 201;
  if (r.status === 400 && /qty/.test(r.body?.error ?? '')) reachedRule++;
  const accepted = r.status === 201 || charged.length > 0;
  if (accepted) bad++;
  say(`qty ${qty} -> HTTP ${r.status}; provider charged ${charged.length ? charged.join(', ') + ' cents' : 'nothing'}; order saved: ${orderSaved ? 'yes' : 'no'}`);
}
const rows = await t.sql('select count(*)::int n from orders');
say(`orders in the database: ${rows[0].n}; charges at the provider: ${t.provider.state.charges.length}`);
// on fixed/ every bad quantity must be refused BY THE QUANTITY RULE (not by some other rule) and the control order must go through
const fixedOk = !LABEL.startsWith('fixed') || reachedRule === 4;
verdict(bad > 0, control.status === 201 && fixedOk);
await t.close();
