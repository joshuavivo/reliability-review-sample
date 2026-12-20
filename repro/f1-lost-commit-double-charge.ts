// F1: the database commits, the connection dies before the app hears it, the client retries: charged twice.
import { setup, say, verdict, LABEL } from './lib.ts';
const t = await setup('f1');
say(`target: ${LABEL}`);

// Cut the app's database connection right after the COMMIT message reaches the server.
let queries = 0, fired = false;
t.proxy.onMessage('toServer', (m) => {
  if (m.name === 'Query' && ++queries === 2 && !fired) { fired = true; return 'closeAfter'; } // 1st = BEGIN, 2nd = COMMIT
  return 'pass';
});

const order = { customer_id: 1, sku: 'poster', qty: 1, idempotency_key: 'order-attempt-7f3a' };
const first = await t.req('POST', '/orders', order);
say(`attempt 1 -> HTTP ${first.status} ${JSON.stringify(first.body)}`);
const retry = await t.req('POST', '/orders', order); // what any client or load balancer does on a 500
say(`attempt 2 (same request, same key) -> HTTP ${retry.status} ${JSON.stringify(retry.body)}`);

const orders = await t.sql('select id from orders');
const charges = t.provider.state.charges;
say(`fault fired: ${fired}`);
say(`orders in database: ${orders.length}`);
say(`charges at the payment provider: ${charges.length}  (${charges.map((c: any) => c.amount_cents + ' cents').join(', ')})`);
// positive evidence: the fault fired, the first answer was an error, exactly the charges and orders counted below exist
verdict(charges.length > 1, fired && first.status === 500 && charges.length >= 1 && orders.length >= 1);
await t.close();
