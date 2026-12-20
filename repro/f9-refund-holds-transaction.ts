// F9: the refund calls the payment provider while a database transaction (and a pooled connection) is held open.
import { setup, say, verdict, LABEL } from './lib.ts';
const t = await setup('f7', { poolMax: 2 }); // a small pool, as many small deployments have
say(`target: ${LABEL}`);

for (const sku of ['mug', 'mug', 'mug']) await t.req('POST', '/orders', { customer_id: 1, sku, qty: 1, idempotency_key: `k-${Math.random()}` });
t.provider.state.delayMs = 1500; // the provider has a slow moment

const t0 = Date.now();
const r1 = t.req('POST', '/orders/1/refund');
const r2 = t.req('POST', '/orders/2/refund');
await new Promise((r) => setTimeout(r, 400));
const idle = await t.sql("select count(*)::int n from pg_stat_activity where datname = $1 and state = 'idle in transaction'", [t.db]);
say(`400 ms into two slow refunds: connections 'idle in transaction' = ${idle[0].n}`);
const t1 = Date.now();
const read = await t.req('GET', '/orders/3'); // an unrelated, trivial read
const readMs = Date.now() - t1;
say(`unrelated GET /orders/3 -> HTTP ${read.status} in ${readMs} ms (a primary-key read)`);
await Promise.all([r1, r2]);
say(`both refunds finished after ${Date.now() - t0} ms`);
verdict(readMs > 800);
await t.close();
