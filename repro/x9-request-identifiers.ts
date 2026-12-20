// X9 (check on the fixed code only): customer ids and idempotency keys from a request must be well formed before anything is charged.
import { setup, say, verdict, LABEL } from './lib.ts';
const t = await setup('x9');
say(`target: ${LABEL}`);

const cases: [string, any][] = [
  ['customer_id "1:2" (text)', { customer_id: '1:2', sku: 'mug', qty: 1, idempotency_key: 'k1' }],
  ['customer_id " 2" (text with a space)', { customer_id: ' 2', sku: 'mug', qty: 1, idempotency_key: 'k2' }],
  ['customer_id 1.5', { customer_id: 1.5, sku: 'mug', qty: 1, idempotency_key: 'k3' }],
  ['key "2:k" (contains a colon)', { customer_id: 1, sku: 'mug', qty: 1, idempotency_key: '2:k' }],
  ['key that is an object', { customer_id: 1, sku: 'mug', qty: 1, idempotency_key: { a: 1 } }],
  ['key of 2000 characters', { customer_id: 1, sku: 'mug', qty: 1, idempotency_key: 'x'.repeat(2000) }],
];
let bad = 0;
for (const [label, body] of cases) {
  const before = t.provider.state.charges.length;
  const r = await t.req('POST', '/orders', body);
  const charged = t.provider.state.charges.length - before;
  if (r.status !== 400 || charged) bad++;
  say(`${label} -> HTTP ${r.status}; charges made: ${charged}`);
}
const w = await t.req('POST', '/wallet/spend', { customer_id: '2', amount_cents: 100, ref: 'x' });
const g = await t.req('POST', '/customers/99999999999999999999/welcome-credit');
if (w.status !== 400 || g.status !== 400) bad++;
say(`wallet spend with customer_id "2" (text) -> HTTP ${w.status}; welcome credit for customer 99999999999999999999 -> HTTP ${g.status}`);
const ok = await t.req('POST', '/orders', { customer_id: 1, sku: 'mug', qty: 1, idempotency_key: 'order_2026-12-19-a' });
say(`a well-formed request -> HTTP ${ok.status}`);
verdict(bad > 0 || ok.status >= 300);
await t.close();
