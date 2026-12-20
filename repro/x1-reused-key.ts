// X1 (check on the fixed code only): the same idempotency key sent with a different request must be refused.
import { setup, say, verdict, LABEL } from './lib.ts';
const t = await setup('x1');
say(`target: ${LABEL}`);

const a = await t.req('POST', '/orders', { customer_id: 1, sku: 'poster', qty: 1, idempotency_key: 'key-A' });
say(`request 1 (key-A, qty 1) -> HTTP ${a.status} ${JSON.stringify(a.body)}`);
const b = await t.req('POST', '/orders', { customer_id: 1, sku: 'poster', qty: 3, idempotency_key: 'key-A' });
say(`request 2 (key-A again, qty 3) -> HTTP ${b.status} ${JSON.stringify(b.body)}`);
const c = await t.req('POST', '/orders', { customer_id: 1, sku: 'poster', qty: 1, idempotency_key: 'key-A' });
say(`request 3 (key-A again, qty 1, a true repeat) -> HTTP ${c.status} ${JSON.stringify(c.body)}`);
const charges = t.provider.state.charges;
say(`charges at the provider: ${charges.length} (${charges.map((x: any) => x.amount_cents).join(', ')} cents); orders in database: ${(await t.sql('select 1 from orders')).length}`);
const claimedWrong = b.status < 300 && b.body?.charged_cents !== charges[0]?.amount_cents;
verdict(b.status !== 409 || claimedWrong || charges.length !== 1 || c.status !== 200);
await t.close();
