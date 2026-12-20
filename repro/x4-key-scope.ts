// X4 (check on the fixed code only): two different customers choose the same idempotency key.
import { setup, say, verdict, LABEL } from './lib.ts';
const t = await setup('x4');
say(`target: ${LABEL}`);

const a = await t.req('POST', '/orders', { customer_id: 1, sku: 'poster', qty: 1, idempotency_key: 'order-1' });
say(`customer 1, key order-1 -> HTTP ${a.status} ${JSON.stringify(a.body)}`);
const b = await t.req('POST', '/orders', { customer_id: 2, sku: 'mug', qty: 1, idempotency_key: 'order-1' });
say(`customer 2, the same key order-1, a different purchase -> HTTP ${b.status} ${JSON.stringify(b.body)}`);
const c = await t.req('POST', '/orders', { customer_id: 1, sku: 'poster', qty: 1, idempotency_key: 'order-1' });
say(`customer 1 repeats its own request -> HTTP ${c.status} ${JSON.stringify(c.body)}`);
const charges = t.provider.state.charges;
say(`charges at the provider: ${charges.length} (${charges.map((x: any) => x.amount_cents).join(', ')} cents); orders in database: ${(await t.sql('select 1 from orders')).length}`);
verdict(!(a.status === 201 && b.status === 201 && c.status === 200 && charges.length === 2));
await t.close();
