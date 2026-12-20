// X2 (check on the fixed code only): the provider refunded, then the final database write fails. Can the refund be completed?
import { setup, say, verdict, LABEL } from './lib.ts';
const t = await setup('x2');
say(`target: ${LABEL}`);

await t.req('POST', '/orders', { customer_id: 1, sku: 'mug', qty: 1, idempotency_key: 'k-x2' });
// Cut the connection at the BEGIN of the final write (the provider call has already succeeded by then).
let fired = false;
t.proxy.onMessage('toServer', (m) => (m.name === 'Query' && !fired && (fired = true) ? 'close' : 'pass'));

const r1 = await t.req('POST', '/orders/1/refund');
say(`refund attempt 1 -> HTTP ${r1.status} ${JSON.stringify(r1.body)}   (fault fired: ${fired})`);
say(`refunds sent by the provider so far: ${t.provider.state.refunds.length}`);
const r2 = await t.req('POST', '/orders/1/refund');
say(`refund attempt 2 -> HTTP ${r2.status} ${JSON.stringify(r2.body)}`);
const [o] = await t.sql('select status from orders where id = 1');
const [l] = await t.sql("select count(*)::int n from ledger where kind = 'refund'");
say(`provider refunds = ${t.provider.state.refunds.length}; order status = ${o.status}; refund ledger rows = ${l.n}`);
verdict(!(r2.status === 200 && o.status === 'refunded' && l.n === 1 && t.provider.state.refunds.length === 1));
await t.close();
