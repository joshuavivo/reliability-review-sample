// X5 (check on the fixed code only): two requests with the SAME customer and key but different quantities arrive together.
import { setup, say, verdict, LABEL } from './lib.ts';
const t = await setup('x5');
say(`target: ${LABEL}`);

t.provider.state.slowFirstChargeResponseMs = 400; // the first charge is recorded at the provider but its answer is slow
const first = t.req('POST', '/orders', { customer_id: 1, sku: 'poster', qty: 1, idempotency_key: 'same-key' });
await new Promise((r) => setTimeout(r, 100));
const second = t.req('POST', '/orders', { customer_id: 1, sku: 'poster', qty: 3, idempotency_key: 'same-key' });
const [a, b] = await Promise.all([first, second]);
say(`request A (qty 1) -> HTTP ${a.status} ${JSON.stringify(a.body)}`);
say(`request B (qty 3) -> HTTP ${b.status} ${JSON.stringify(b.body)}`);
const charges = t.provider.state.charges;
say(`charges at the provider: ${charges.length} (${charges.map((x: any) => x.amount_cents).join(', ')} cents)`);
const orders = await t.sql('select qty, total_cents, status from orders order by id');
for (const o of orders) say(`order saved: qty ${o.qty}, total ${o.total_cents} cents, status ${o.status}`);
const mismatch = orders.filter((o: any) => o.status !== 'pending' && !charges.some((c: any) => Number(c.amount_cents) === Number(o.total_cents)));

// A charge that fails at the provider must not strand the key: the same request, sent again, goes through once.
const chargesBefore = charges.length; // the race above made this many
t.provider.state.failNextCharge = true;
const f1 = await t.req('POST', '/orders', { customer_id: 2, sku: 'mug', qty: 1, idempotency_key: 'key-after-failure' });
const f2 = await t.req('POST', '/orders', { customer_id: 2, sku: 'mug', qty: 1, idempotency_key: 'key-after-failure' });
say(`provider fails the charge: HTTP ${f1.status}; the same request sent again: HTTP ${f2.status} ${JSON.stringify(f2.body)}`);
const afterFail = t.provider.state.charges.length - chargesBefore;
say(`charges made for that purchase: ${afterFail}`);
verdict(mismatch.length > 0 || chargesBefore !== 1 || f2.status >= 300 || afterFail !== 1);
await t.close();
