// X7 (check on the fixed code only): the card is charged, then recording the order fails. Can a retry finish the order?
import { setup, say, verdict, LABEL } from './lib.ts';
const t = await setup('x7');
say(`target: ${LABEL}`);

// Part 1: cut the database connection at the BEGIN of the final write, after the provider has charged.
let fired = false;
t.proxy.onMessage('toServer', (m) => (m.name === 'Query' && !fired && (fired = true) ? 'close' : 'pass'));
const a = await t.req('POST', '/orders', { customer_id: 1, sku: 'mug', qty: 1, idempotency_key: 'k-crash' });
say(`attempt 1 -> HTTP ${a.status} ${JSON.stringify(a.body)}   (fault fired: ${fired}); charges so far: ${t.provider.state.charges.length}`);
const b = await t.req('POST', '/orders', { customer_id: 1, sku: 'mug', qty: 1, idempotency_key: 'k-crash' });
say(`retry of the same request -> HTTP ${b.status} ${JSON.stringify(b.body)}`);
const [o] = await t.sql("select status from orders where idempotency_key = 'k-crash'");
const [l] = await t.sql("select count(*)::int n from ledger where kind = 'charge'");
const [j] = await t.sql("select count(*)::int n from jobs where kind = 'supplier_payout'");
say(`charges at the provider: ${t.provider.state.charges.length}; order status: ${o.status}; ledger charge rows: ${l.n}; payout jobs: ${j.n}`);
const part1 = t.provider.state.charges.length === 1 && o.status === 'paid' && l.n === 1 && j.n === 1 && b.status < 300;

// Part 2: the provider charges an amount different from the reserved one. That must stop for a person, not stay 'pending'.
t.provider.state.chargeAmountOverride = 1;
const c = await t.req('POST', '/orders', { customer_id: 2, sku: 'poster', qty: 1, idempotency_key: 'k-mismatch' });
const before = t.provider.state.charges.length;
const d = await t.req('POST', '/orders', { customer_id: 2, sku: 'poster', qty: 1, idempotency_key: 'k-mismatch' });
const [m] = await t.sql("select status from orders where idempotency_key = 'k-mismatch'");
say(`provider charged the wrong amount: HTTP ${c.status}; order status: ${m.status}; the retry -> HTTP ${d.status}; extra charges by the retry: ${t.provider.state.charges.length - before}`);
const part2 = m.status === 'needs_review' && t.provider.state.charges.length === before;
verdict(!(part1 && part2));
await t.close();
