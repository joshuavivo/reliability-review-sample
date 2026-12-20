// F6: the wallet spend endpoint trusts the amount it is given. A negative amount adds money.
import { setup, say, verdict, LABEL } from './lib.ts';
const t = await setup('f6');
say(`target: ${LABEL}`);

for (const amount of [-500, 0.5, 400]) {
  const r = await t.req('POST', '/wallet/spend', { customer_id: 2, amount_cents: amount, ref: `ref-${amount}` });
  const [c] = await t.sql('select balance_cents from customers where id = 2');
  say(`spend ${amount} cents -> HTTP ${r.status} ${JSON.stringify(r.body)}; balance_cents is now ${c.balance_cents}`);
}
// Does the database itself refuse a "spend" ledger line that adds money?
let dbRefuses = false;
try { await t.sql("insert into ledger (customer_id, kind, amount_cents, ref) values (2,'spend',500,'direct')"); } catch { dbRefuses = true; }
say(`direct insert of a 'spend' ledger line of +500: ${dbRefuses ? 'refused by the database' : 'accepted by the database'}`);
const [c] = await t.sql('select balance_cents from customers where id = 2');
say(`a wallet of 1000 that made one legitimate spend of 400 should hold 600, it holds ${c.balance_cents}`);
verdict(Number(c.balance_cents) !== 600);
await t.close();
