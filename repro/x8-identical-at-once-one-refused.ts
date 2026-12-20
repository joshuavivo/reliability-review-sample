// X8 (check on the fixed code only): two identical requests arrive together and the provider refuses one of the two calls.
import { setup, say, verdict, LABEL } from './lib.ts';
const t = await setup('x8');
say(`target: ${LABEL}`);

t.provider.state.delayMs = 200;          // both calls are in flight together
t.provider.state.failNextCharge = true;  // the provider refuses whichever call it handles first
const order = { customer_id: 1, sku: 'poster', qty: 1, idempotency_key: 'k-twin' };
const [a, b] = await Promise.all([t.req('POST', '/orders', order), t.req('POST', '/orders', order)]);
const charges = t.provider.state.charges;
const [o] = await t.sql("select status from orders where idempotency_key = 'k-twin'");
const [l] = await t.sql("select count(*)::int n from ledger where kind = 'charge'");
const [j] = await t.sql("select count(*)::int n from jobs where kind = 'supplier_payout'");
say(`charges at the provider: ${charges.length}; order status: ${o.status}; ledger charge rows: ${l.n}; payout jobs: ${j.n}`);
const told = [a, b].some((r) => r.status < 300);
const recorded = o.status === 'paid' && l.n === 1 && j.n === 1;
say(`some client was told the order succeeded: ${told ? 'yes' : 'no'}; the payment is recorded: ${recorded ? 'yes' : 'no'}`);
// Success may only be reported when the payment is recorded; and exactly one charge, recorded once.
verdict(!(charges.length === 1 && (!told || (o.status === 'paid' && l.n === 1 && j.n === 1)) && l.n <= 1 && j.n <= 1));
await t.close();
