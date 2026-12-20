// F3: "one welcome credit per customer" is checked with a SELECT and then written with an INSERT.
import { setup, say, verdict, LABEL } from './lib.ts';
const t = await setup('f3');
say(`target: ${LABEL}`);

// 12 requests at once for the same customer: a double-click, a retrying client, or a script.
const results = await Promise.all(Array.from({ length: 12 }, () => t.req('POST', '/customers/3/welcome-credit')));
const ok = results.filter((r) => r.status === 200).length;
say(`12 simultaneous claims: ${ok} answered 200 (credited), ${results.length - ok} refused`);
const [c] = await t.sql('select balance_cents from customers where id = 3');
const [l] = await t.sql("select count(*)::int n from ledger where kind = 'welcome' and customer_id = 3");
say(`policy is one 500-cent credit. balance_cents = ${c.balance_cents}, welcome ledger rows = ${l.n}`);
verdict(l.n > 1, ok >= 1 && l.n >= 1 && Number(c.balance_cents) >= 500);
await t.close();
