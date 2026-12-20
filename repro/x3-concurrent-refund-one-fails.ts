// X3 (check on the fixed code only): two refund requests for one order arrive together; the provider call of one of them fails.
import { setup, say, verdict, LABEL } from './lib.ts';
const t = await setup('x3');
say(`target: ${LABEL}`);

await t.req('POST', '/orders', { customer_id: 1, sku: 'mug', qty: 1, idempotency_key: 'k-x3' });
t.provider.state.delayMs = 200;
t.provider.state.failRefundOnCall = 2; // the second provider call fails
const [a, b] = await Promise.all([t.req('POST', '/orders/1/refund'), t.req('POST', '/orders/1/refund')]);
say(`two simultaneous refund requests -> HTTP ${a.status} and HTTP ${b.status}`);
const [o] = await t.sql('select status from orders where id = 1');
const [l] = await t.sql("select count(*)::int n from ledger where kind = 'refund'");
say(`provider refunds = ${t.provider.state.refunds.length}; order status = ${o.status}; refund ledger rows = ${l.n}`);
const ok = o.status === 'refunded' && l.n === 1 && t.provider.state.refunds.length === 1;
verdict(!ok);
await t.close();
