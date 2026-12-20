// F2: the provider delivers the same webhook event twice (it does this when it does not get a reply in time).
import { setup, say, verdict, LABEL } from './lib.ts';
const t = await setup('f2');
say(`target: ${LABEL}`);

const event = { id: 'evt_1001', type: 'topup.succeeded', customer_id: 1, amount_cents: 2500 };
const { raw, sig } = t.signed(event);
const post = (body: string, signature: string) => t.reqRaw('/webhooks/payments', body, { 'x-signature': signature });

const bad = await post(raw, 'deadbeef');
say(`unsigned/forged delivery -> HTTP ${bad.status}   (signature check works)`);
const d1 = await post(raw, sig);
const d2 = await post(raw, sig); // identical redelivery of evt_1001
say(`delivery 1 of evt_1001 -> HTTP ${d1.status} ${JSON.stringify(d1.body)}`);
say(`delivery 2 of evt_1001 -> HTTP ${d2.status} ${JSON.stringify(d2.body)}`);

const [c] = await t.sql('select balance_cents from customers where id = 1');
const [l] = await t.sql("select count(*)::int n from ledger where kind = 'topup' and customer_id = 1");
say(`customer paid 2500 cents once. balance_cents = ${c.balance_cents}, topup ledger rows = ${l.n}`);
verdict(Number(c.balance_cents) > 2500, bad.status === 401 && d1.status === 200 && Number(c.balance_cents) >= 2500 && l.n >= 1);
await t.close();
