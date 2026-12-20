// F4: the wallet balance is changed in one statement and its ledger line is written in another, outside any transaction.
import { setup, say, verdict, LABEL } from './lib.ts';
const t = await setup('f4');
say(`target: ${LABEL}`);

// Cut the app's database connection just before its second INSERT/UPDATE statement is sent
// (each pooled statement travels as Parse/Bind/Execute/Sync; the app sends two).
let parses = 0, fired = false;
t.proxy.onMessage('toServer', (m) => {
  if (m.name === 'Parse' && ++parses === 2 && !fired) { fired = true; return 'close'; }
  return 'pass';
});

const r = await t.req('POST', '/wallet/spend', { customer_id: 2, amount_cents: 400, ref: 'order-88' });
say(`spend 400 cents from a 1000-cent wallet -> HTTP ${r.status} ${JSON.stringify(r.body)}`);
const [c] = await t.sql('select balance_cents from customers where id = 2');
const [l] = await t.sql("select coalesce(sum(amount_cents),0)::int s, count(*)::int n from ledger where customer_id = 2");
say(`fault fired: ${fired}`);
say(`balance_cents = ${c.balance_cents}; ledger rows for this customer = ${l.n}`);
const gap = 1000 + Number(l.s) - Number(c.balance_cents);
say(`opening balance 1000 + ledger sum ${l.s} = ${1000 + Number(l.s)}; balance says ${c.balance_cents}; unexplained difference = ${gap} cents`);
verdict(gap !== 0, fired && r.status === 500 && Number(c.balance_cents) > 0);
await t.close();
