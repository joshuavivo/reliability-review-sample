// F9: the refund calls the payment provider while a database transaction (and a pooled connection) is held open.
import { setup, say, verdict, LABEL } from './lib.ts';
const t = await setup('f9', { poolMax: 2 }); // a small pool, as many small deployments have
say(`target: ${LABEL}`);

const created: number[] = [];
for (const n of [1, 2, 3]) created.push((await t.req('POST', '/orders', { customer_id: 1, sku: 'mug', qty: 1, idempotency_key: `k-refund-${n}` })).status);
say(`three orders created -> HTTP ${created.join(', ')}`);
t.provider.state.delayMs = 1500; // the provider has a slow moment

const t0 = Date.now();
const p1 = t.req('POST', '/orders/1/refund');
const p2 = t.req('POST', '/orders/2/refund');
await new Promise((r) => setTimeout(r, 400));
const idle = await t.sql("select count(*)::int n from pg_stat_activity where datname = $1 and state = 'idle in transaction'", [t.db]);
say(`400 ms into two slow refunds: connections 'idle in transaction' = ${idle[0].n}`);
const t1 = Date.now();
const read = await t.req('GET', '/orders/3'); // an unrelated, trivial read
const readMs = Date.now() - t1;
say(`unrelated GET /orders/3 -> HTTP ${read.status} in ${readMs} ms (a primary-key read)`);
const [r1, r2] = await Promise.all([p1, p2]);
const finishedMs = Date.now() - t0;
say(`both refunds -> HTTP ${r1.status} and ${r2.status}, finished after ${finishedMs} ms`);
// positive evidence: orders created, refunds succeeded, the slow provider really was waited for, the read found its order
verdict(readMs > 800, created.every((c) => c === 201) && r1.status === 200 && r2.status === 200 && read.status === 200 && finishedMs >= 1400);
await t.close();
