// X6 (check on the fixed code only): the first charge is refused, the product's price changes, the same request is sent again.
import { setup, say, verdict, LABEL } from './lib.ts';
const t = await setup('x6');
say(`target: ${LABEL}`);

const fixed = LABEL.startsWith('fixed');
t.provider.state.failNextCharge = true;
const a = await t.req('POST', '/orders', { customer_id: 1, sku: 'poster', qty: 1, idempotency_key: 'k-price' });
say(`attempt 1 (poster at 2000 cents, the provider refuses) -> HTTP ${a.status}`);
await t.sql(`update products set ${fixed ? 'price_cents = 2500' : 'price = 25.00'} where sku = 'poster'`);
say('the price of the poster is now 2500 cents');
const b = await t.req('POST', '/orders', { customer_id: 1, sku: 'poster', qty: 1, idempotency_key: 'k-price' });
say(`attempt 2 (same request) -> HTTP ${b.status} ${JSON.stringify(b.body)}`);
const charges = t.provider.state.charges.map((c: any) => Number(c.amount_cents));
const [o] = await t.sql('select total_cents, status from orders');
say(`charged at the provider: ${charges.join(', ')} cents; order saved: total ${o.total_cents} cents, status ${o.status}`);
verdict(!(charges.length === 1 && Number(o.total_cents) === charges[0] && charges[0] === 2000));
await t.close();
