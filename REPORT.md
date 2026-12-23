# Sample report: Postgres and payments reliability review

**In short:** this app can charge a customer twice, credit a wallet twice, give out a one-time credit ten times, and pay a supplier twice for one order. Each problem below was made to happen against a real PostgreSQL database, with the script and its output, and comes with a plan for fixing it.

*The app, the company and everyone in it are invented for this sample; see [About this sample](#about-this-sample).*

## What could happen to the money

| What goes wrong | When it happens | What it cost in the test | Details |
|---|---|---|---|
| A customer is charged twice | The connection drops just as the order is saved, and they try again | 2 orders and 2 charges for one purchase | F1 |
| A wallet is credited twice | The payment provider sends the same notice twice | $50 in the wallet after a $25 payment | F2 |
| A one-time welcome credit is claimed again and again | Many requests arrive at the same moment | 10 credits for one customer | F3 |
| A supplier is paid twice | Two background workers pick up the same job | 2 payouts of $20 for one order | F5 |
| A customer adds money to their own wallet | They "spend" a negative amount | A $10 wallet became $15 | F6 |
| A card is charged a nonsense amount | The order quantity is negative or a fraction | A charge of minus $20; a charge of $30 with no order saved | F7 |

The full list, including three smaller or harder-to-see problems, is next.

## Summary: what can lose or double money

Findings that touch money come first, then by severity. The two severity levels used here are defined only by what the reproduction shows:

- **High:** the reproduction ends with a whole charge, credit, payout or ledger movement that is wrong or unrecorded.
- **Medium:** the reproduction ends with money wrong by less than a whole transaction, or with ordinary requests held up while a dependency is slow.

| # | Severity | Area | What goes wrong | What the reproduction shows |
|---|---|---|---|---|
| F1 | High | Dead connections | A retry after a lost COMMIT charges the customer twice. | After one failed request and its retry, the database holds 2 orders and the provider holds 2 charges. |
| F2 | High | Webhooks and money writes | A repeated webhook credits the wallet twice. | A wallet of 5000 cents after the customer paid 2500. |
| F3 | High | Webhooks and money writes | The one-time welcome credit can be claimed more than once. | 10 credits for one customer out of 12 requests sent at the same moment. |
| F4 | High | Webhooks and money writes | A wallet spend and its ledger line are written separately. | After a connection cut between them, the balance is 400 cents lower than the ledger explains. |
| F5 | High | Jobs and outbox | Two workers can pay the supplier twice for one order. | 2 payouts of 2000 cents for 1 order. |
| F6 | High | Found along the way (money writes) | A wallet spend takes the amount as given, so a negative amount adds money. | A spend of -500 cents raised a 1000-cent wallet to 1500. |
| F7 | High | Webhooks and money writes | An order takes the quantity as given: zero, negative, fractional and huge values reach the card charge. | A quantity of -1 charged -2000 cents; a quantity of 1.5 charged 3000 cents and saved no order. |
| F8 | Medium | Found along the way (money writes) | Prices are floats, converted to cents with `Math.floor`. | 19.99 charged as 19.98; about 1 in 12 price and quantity pairs is a cent short in the arithmetic check. |
| F9 | Medium | Pools and timeouts | A refund holds a database transaction open while it calls the provider. | With a pool of 2 and a provider taking 1.5 s, an unrelated read waited 1.1 s. A larger pool takes more slow refunds to fill; that was not run. |

F6 and F8 are outside the four failure modes the review is built around; they are included as examples of something found along the way.

**If you read only one thing:** run `repro/f1-lost-commit-double-charge.ts` (command below) and watch the second charge happen.

## About this sample

The MIT licence in `LICENSE` covers the code. The text of `REPORT.md` is copyright Joshua Vivo and is not licensed for reuse as a template; you may share it unmodified.

**Everything in this report is fictional.** The company (Quillmere Goods, fictional), the app, the people and the data were invented for this sample. Nothing here comes from any real client's code. The defects were written into the app on purpose so each one could be reproduced. A real report has the same shape, with the buyer's code in place of `app/`. How many findings a real review has, and which of them can be reproduced, depends on the code. The defects here were planted, so this sample shows the method and the shape of the report, not a hit rate.

This is a sample of the report from the review described at https://shadowvivo.com/reliability-review/.

**How it was made:** this sample, its app and its scripts were built with AI assistance (Claude), then every output below was produced by running the scripts, not written by hand.

**Scope of this sample:** a small order-and-wallet service (Node.js, TypeScript, `pg`, one PostgreSQL database, one payment provider), 276 lines of TypeScript and SQL in `app/`, reviewed read-only. The sample app is small on purpose, so a reader can follow all of it; the scope the review covers is on the [offer page](https://shadowvivo.com/reliability-review/). Every reproduction ran on a throwaway PostgreSQL 16.14 on a laptop, never on a live database.

## How to reproduce

```
./run.sh
```

This starts a disposable PostgreSQL on port 55455, runs all nine scripts against `app/` then against the appendix code, then stops the database. The outputs pasted below are the saved ones in `repro/out/` and `fixed/out/`; a new run writes its own to `run-output/`. To run one script, start PostgreSQL yourself on 55455 and run `TARGET=app node repro/f1-lost-commit-double-charge.ts`. See `README.md`.

Versions used for every output below: PostgreSQL 16.14, Node v26.3.0, pg 8.23.1, pg-fault-proxy 0.1.2 (`repro/out/_versions.txt`). Where a connection has to die at an exact moment, the script uses `pg-fault-proxy` to cut it at a chosen protocol message, so the failure happens on demand and not by luck.

**How to confirm a fix:** after a fix is made, the same script is run again. A pass is needed and is not by itself proof that the fix is complete. The sample's own worked fixes are in the appendix; the fixes in each finding are plans with a small illustrative diff, not deliverables.

---

## F1. A retry after a lost COMMIT charges the customer twice

**Severity:** High. **Area:** Dead connections.
**Where:** `app/orders.ts:16` charges the card with no idempotency key; lines 20 to 32 then save the order in a transaction; `app/server.ts:48` turns any error into a plain 500.

**What happens:** The app charges the card first, then saves the order. If the database connection dies after PostgreSQL has received `COMMIT` but before the app is told, PostgreSQL keeps the order, the app sees an error and answers 500. A client, mobile app or load balancer that retries then charges the card again and saves a second order. Neither the database nor the provider can tell the second request is a repeat, because no key is sent.

**Reproduction:** `repro/f1-lost-commit-double-charge.ts`, saved output `repro/out/f1-lost-commit-double-charge.txt`:

```
target: app
attempt 1 -> HTTP 500 {"error":"internal error"}
attempt 2 (same request, same key) -> HTTP 201 {"order_id":2,"charged_cents":2000}
fault fired: true
orders in database: 2
charges at the payment provider: 2  (2000 cents, 2000 cents)

RESULT: DEFECT REPRODUCED
```

The first attempt got a 500, yet the order it sent was saved. The key in the script is the client's key; the app ignores it.

**Fix plan:** the client sends one key per purchase and reuses it on every retry. The server reserves the key before it charges anything: it inserts an order row with status `pending` and the amount (customer, key, product, quantity, total) under a unique constraint on the customer and the key. Only the request that wins that insert calls the provider for the first time. A request that loses it reads the reserved row. The same request after the order is paid gets the stored result; a different request gets a 409. The same request while the order is not finished is a retry: it takes the amount stored on the reserved row (not a freshly computed one, so a price that changed in between cannot change what is charged; the stored amount is what the customer was shown the first time), asks the provider whether a charge already exists for the key, and only charges if none does. The provider call carries the customer and the key together as its idempotency key. Before a request gives up on a refused charge and marks the row `failed`, it asks the provider once more for a charge under the key, because an identical request that is in flight at the same moment calls the provider too (the provider dedupes on the key) and may have been charged. After the charge, the server checks that the amount the provider returns equals the reserved amount, then marks the row `paid` (from `pending` or `failed`) and writes the ledger line and the payout job in one transaction, once. If that update changes no row, the server reads the order again and answers from what is stored: a request is told it succeeded only when the payment is recorded. A refused charge with no charge found marks the row `failed`, and the same request sent again takes it back. A charge for the wrong amount marks the row `needs_review` and stops. Illustrative diff (the working version is in the appendix):

```diff
+  const reserved = await pool.query("insert into orders (customer_id, sku, qty, total_cents, idempotency_key, status) values (...,'pending') on conflict (customer_id, idempotency_key) do nothing returning id, total_cents", [...]);
+  // lost the insert: same request, unfinished -> retry with cents = the reserved total_cents; otherwise stored result or 409
-  const charge = await provider.charge(customer_id, cents);
+  let charge = retry ? await provider.findCharge(key) : null;          // a charge may already exist
+  if (!charge) charge = await provider.charge(customer_id, cents, key); // key = customer_id:idempotency_key
+  if (Number(charge.amount_cents) !== cents) { /* set status 'needs_review' and stop */ }
+  await client.query("update orders set status = 'paid', charge_id = $2 where id = $1 and status in ('pending', 'failed')", [orderId, charge.id]);
```
plus `idempotency_key text not null` and `unique (customer_id, idempotency_key)` on `orders`.

**Limits of the sample's fix.** This is what a production version would still need.
- (a) Two requests can work on the same reserved order at the same time. The fix makes the outcome correct for the cases checked (`repro/x5` to `x8`), but a production version would give each attempt a lease, so that only its owner can change the row.
- (b) A retry after a failed charge charges the price stored at the first attempt, by design. A production version would expire a reservation after a short window and quote again.
- (c) Nothing completes a `pending` order unless the client sends the request again. A production version needs a reconciliation job. A `needs_review` order (the provider charged a different amount than reserved) waits for a person.
- (d) The lookup of a charge by its key assumes the real provider offers one, and that it handles two simultaneous calls with the same key safely; the stand-in provider does both.

Scoping exactly this kind of work is what the fix quote at the end of a real review is for.

**Not examined:** the plan relies on the provider honouring an idempotency key the way many providers document one (key lifetime, what happens to a reused key with another amount). The stand-in provider in `repro/lib.ts` does; a real provider would be read against its documentation. Two requests with the same customer and key arriving together, including with different quantities, a price change between a refused charge and its retry, and a charge captured but not recorded are covered by the checks `repro/x5` to `x8` (see the appendix).

---

## F2. A repeated webhook credits the wallet twice

**Severity:** High. **Area:** Webhooks and money writes.
**Where:** `app/wallet.ts:7` to `:27` (`handleTopup`). The event's `id` is stored in the ledger (line 17) but never checked.

**What happens:** Many payment providers resend a webhook when they do not get a reply in time. Each delivery adds the amount again.

**Reproduction:** `repro/f2-webhook-double-credit.ts`, saved output `repro/out/f2-webhook-double-credit.txt`:

```
target: app
unsigned/forged delivery -> HTTP 401   (signature check works)
delivery 1 of evt_1001 -> HTTP 200 {"credited":2500}
delivery 2 of evt_1001 -> HTTP 200 {"credited":2500}
customer paid 2500 cents once. balance_cents = 5000, topup ledger rows = 2

RESULT: DEFECT REPRODUCED
```

**Fix plan:** let the database refuse a second ledger row for the same event, and credit the balance only when the row went in. Illustrative diff:

```diff
+create unique index ledger_topup_once on ledger (ref) where kind = 'topup';
-    await client.query('update customers set balance_cents = balance_cents + $1 where id = $2', ...);
-    await client.query("insert into ledger (...) values ($1,'topup',$2,$3)", ...);
+    const fresh = await client.query("insert into ledger (...) values ($1,'topup',$2,$3) on conflict (ref) where kind = 'topup' do nothing returning id", ...);
+    if (fresh.rows[0]) { await client.query('update customers set balance_cents = balance_cents + $1 where id = $2', ...); }
```

**Not examined:** late and out-of-order events: the app handles one event type (`topup.succeeded`), so there is no ordering to get wrong in this sample. A real provider's retry schedule was not checked.

---

## F3. The welcome credit can be claimed many times at once

**Severity:** High. **Area:** Webhooks and money writes (a credit applied more than once).
**Where:** `app/wallet.ts:36` counts existing welcome credits, then `:44` inserts one. Both run inside a transaction, which does not help: under PostgreSQL's default isolation level two transactions can both see "none yet".

**What happens:** Several requests at the same moment all pass the check before any of them has written. A double-click gives 2 credits; the run below sends 12 at once.

**Reproduction:** `repro/f3-welcome-credit-race.ts`, saved output `repro/out/f3-welcome-credit-race.txt`:

```
target: app
12 simultaneous claims: 10 answered 200 (credited), 2 refused
policy is one 500-cent credit. balance_cents = 5000, welcome ledger rows = 10

RESULT: DEFECT REPRODUCED
```

How many get through varies from run to run; more than one got through in every run made.

**Fix plan:** let the database enforce "one per customer" and drop the check. Illustrative diff:

```diff
+create unique index ledger_welcome_once on ledger (customer_id) where kind = 'welcome';
-    const seen = await client.query("select count(*)::int as n from ledger where ... kind = 'welcome'", ...);
-    if (seen.rows[0].n > 0) { ...409 }
-    await client.query("insert into ledger (...) values ($1,'welcome',500)", ...);
+    const ins = await client.query("insert into ledger (...) values ($1,'welcome',500) on conflict (customer_id) where kind = 'welcome' do nothing returning id", ...);
+    if (!ins.rows[0]) { ...409 }
```

**Not examined:** other check-then-write patterns outside this endpoint (none seen in the 276 lines read). Nothing limits how often one person can claim across several accounts: that is a product rule, not a database one.

---

## F4. The wallet balance and its record are written in separate steps

**Severity:** High. **Area:** Webhooks and money writes (triggered by a dropped connection).
**Where:** `app/wallet.ts:61` to `:70` (`spend`). The balance update and the ledger insert are two separate `pool.query` calls, each its own transaction, and may even run on different connections.

**What happens:** If anything fails between the two (a dropped connection, a restart, an error in the second statement), the money has left the wallet and no record says why.

**Reproduction:** `repro/f4-spend-split-transaction.ts` cuts the connection just before the second statement. Saved output `repro/out/f4-spend-split-transaction.txt`:

```
target: app
spend 400 cents from a 1000-cent wallet -> HTTP 500 {"error":"internal error"}
fault fired: true
balance_cents = 600; ledger rows for this customer = 0
opening balance 1000 + ledger sum 0 = 1000; balance says 600; unexplained difference = 400 cents

RESULT: DEFECT REPRODUCED
```

**Fix plan:** one transaction around both statements: `begin`, the update, the insert, `commit`, with `rollback` on the insufficient-balance path and the connection released with the error otherwise. The customer still sees an error, but no money moves. The diff is the whole function, so it is in `fixed/app-vs-fixed.diff` (appendix).

**Not examined:** whether anything reconciles balances against the ledger (the app has no such job). The same split-write pattern in code outside `app/` is not claimed absent.

---

## F5. Two workers can pay the supplier twice for one order

**Severity:** High. **Area:** Jobs and outbox.
**Where:** `app/jobs.ts:7` selects the oldest queued job with a plain `select`; `:10` calls the provider's payout; `:11` marks the job `done`. The job row is created in the same transaction as the order (`app/orders.ts:28` to `:30`), so a payout is not queued for an order that rolled back.

**What happens:** Nothing stops a second worker, or an overlapping timer run in the same process, from selecting the same row before the first has marked it done. Both call the provider.

**Reproduction:** `repro/f5-payout-runs-twice.ts` starts two workers together against a provider that takes 300 ms. Saved output `repro/out/f5-payout-runs-twice.txt`:

```
target: app
two workers started together: jobs picked up = 1 and 1
payouts sent to the supplier for one order: 2  (2000 cents, 2000 cents)
job status = done

RESULT: DEFECT REPRODUCED
```

**Fix plan:** claim the job in one statement that other workers skip (`update ... where id = (select ... for update skip locked) returning ...`), pass a key per order to the provider, and put the job back to `queued` if the provider call fails. Illustrative diff:

```diff
-  const { rows } = await pool.query("select id, payload from jobs where status = 'queued' order by id limit 1");
+  const { rows } = await pool.query("update jobs set status = 'running' where id = (select id from jobs where status = 'queued' order by id limit 1 for update skip locked) returning id, payload");
-  await provider.payout(job.payload.order_id, job.payload.amount_cents);
+  await provider.payout(job.payload.order_id, job.payload.amount_cents, `payout-order-${job.payload.order_id}`);
```

**Not examined:** a worker that dies after claiming leaves its job `running`; nothing re-queues it. The plan needs a sweep for stale `running` jobs, and the provider key is what makes re-running one safe. The sample does not include that sweep or test it. Retry limits and dead-letter handling were not examined.

---

## F6. A negative amount adds money to the wallet

**Severity:** High. **Area:** found along the way (a money write).
**Where:** `app/wallet.ts:59` to `:71` (`spend`). `amount_cents` is taken from the request body and used as given (line 60); nothing checks that it is a positive whole number, and the schema has no constraint on the sign of a ledger line.

**What happens:** The statement `balance - amount` with a negative amount adds money, and the guard `balance >= amount` is true for any negative number. A fractional amount fails inside the database with a 500; a zero amount passes.

**Reproduction:** `repro/f6-negative-spend.ts`, saved output `repro/out/f6-negative-spend.txt`:

```
target: app
spend -500 cents -> HTTP 200 {"balance_cents":"1500"}; balance_cents is now 1500
spend 0.5 cents -> HTTP 500 {"error":"internal error"}; balance_cents is now 1500
spend 400 cents -> HTTP 200 {"balance_cents":"1100"}; balance_cents is now 1100
direct insert of a 'spend' ledger line of +500: accepted by the database
a wallet of 1000 that made one legitimate spend of 400 should hold 600, it holds 1100

RESULT: DEFECT REPRODUCED
```

**Fix plan:** reject the request unless the amount is a positive whole number, and let the database refuse the same thing, so a later code path cannot reintroduce it. Illustrative diff:

```diff
+  if (!Number.isSafeInteger(amount_cents) || amount_cents <= 0) {
+    return { status: 400, body: { error: 'amount_cents must be a positive whole number' } };
+  }
```
plus `check (kind <> 'spend' or amount_cents < 0)` on `ledger`.

**Not examined:** other endpoints that take an amount from a request. The webhook amount comes from a signed provider event and was not checked for sign or size. There is no upper limit on a spend other than the balance.

---

## F7. The order quantity is used as given, so a card can be charged with no order saved

**Severity:** High. **Area:** Webhooks and money writes (a charge with no matching row).
**Where:** `app/orders.ts:10` takes `qty` from the request body; `:13` to `:16` price and charge it; the order is saved only afterwards (`:20` to `:32`).

**What happens:** A negative quantity produces a negative charge and a saved order with a negative total. A zero quantity produces a zero charge and a saved order. A fractional or very large quantity is charged first and only then rejected by the `qty` column (an integer), so the card is charged and no order exists.

**Reproduction:** `repro/f7-order-qty.ts`, saved output `repro/out/f7-order-qty.txt`:

```
target: app
control: qty 1 -> HTTP 201
qty -1 -> HTTP 201; provider charged -2000 cents; order saved: yes
qty 0 -> HTTP 201; provider charged 0 cents; order saved: yes
qty 1.5 -> HTTP 500; provider charged 3000 cents; order saved: no
qty 3000000000 -> HTTP 500; provider charged 6000000000000 cents; order saved: no
orders in the database: 3; charges at the provider: 5

RESULT: DEFECT REPRODUCED
```

**Fix plan:** validate the quantity before anything is priced or charged (a whole number from 1 to an upper limit that suits the business; 1000 is used in the sample), and let the database refuse the same values. Illustrative diff:

```diff
+  if (!Number.isSafeInteger(qty) || qty < 1 || qty > 1000) {
+    return { status: 400, body: { error: 'qty must be a whole number from 1 to 1000' } };
+  }
```
plus `check (qty > 0)` and `check (total_cents > 0)` on `orders`.

**Not examined:** `customer_id` is not checked either, so an unknown customer would probably fail the same way (charge, then a foreign-key error); that was not run. Product price limits, stock and discounts: the sample has none.

---

## F8. Floating-point prices make some customers pay a cent less

**Severity:** Medium. **Area:** found along the way (a money write, not one of the four failure modes).
**Where:** `app/schema.sql:10` and `:17` (prices and totals are `double precision`); `app/money.ts:7` to `:9` (`Math.floor(dollars * 100)`); `app/orders.ts:13` to `:14`.

**What happens:** 19.99 times 100 is 1998.9999999999998 in floating point, and `Math.floor` turns that into 1998. The customer is charged 19.98.

**Reproduction:** `repro/f8-float-cents.ts`, saved output `repro/out/f8-float-cents.txt`:

```
target: app
mug: price is 1999 cents, customer was charged 1998 cents  [WRONG]
sticker: price is 29 cents, customer was charged 28 cents  [WRONG]
poster: price is 2000 cents, customer was charged 2000 cents  [ok]
the old float expression Math.floor(price * qty * 100) (arithmetic only, not used by the fixed app), over 29997 price/qty pairs: 2508 give the wrong cent count

RESULT: DEFECT REPRODUCED
```

The last line is plain JavaScript arithmetic over every price from $0.01 to $99.99 at quantities 1 to 3. Only undercharges can happen here, because `Math.floor` never rounds up.

**Fix plan:** keep money as whole cents end to end: `price_cents int`, `total_cents bigint`, and the line total is `priceCents * qty`. Illustrative diff:

```diff
-  price double precision not null
+  price_cents int not null
-  return Math.floor(dollars * 100);
+  return priceCents * qty;
```

**Not examined:** tax, discounts, currency conversion and rounding rules: the sample has none. Migrating existing rows from dollars to cents is a data job a real report would size, not just describe.

---

## F9. A refund holds a database transaction open while it calls the provider

**Severity:** Medium. **Area:** Pools and timeouts.
**Where:** `app/orders.ts:46` (`begin`) to `:61` (`commit`) with `await provider.refund(...)` at `:56`, inside the transaction.

**What happens:** For as long as the provider takes to answer, that request holds a pooled database connection and a lock on the order row. With a pool of 2 and a provider that takes 1.5 seconds, two refunds in flight leave no connection for anything else.

**Reproduction:** `repro/f9-refund-holds-transaction.ts`, saved output `repro/out/f9-refund-holds-transaction.txt`:

```
target: app
three orders created -> HTTP 201, 201, 201
400 ms into two slow refunds: connections 'idle in transaction' = 2
unrelated GET /orders/3 -> HTTP 200 in 1105 ms (a primary-key read)
both refunds -> HTTP 200 and 200, finished after 1513 ms

RESULT: DEFECT REPRODUCED
```

Most apps run a larger pool than 2, so it takes more slow requests to starve it; the mechanism is the same, but only the pool of 2 was run.

**Fix plan:** claim the order in one short statement, call the provider with nothing held open, then record the result in a short transaction. If the provider call fails the order stays `refund_pending` (it is not reset, because another request may have just completed the refund). The provider call carries a key, and the final write only records the refund when the order is still `refund_pending`, so the same request can be sent again after a failure in either step. Illustrative diff:

```diff
-    await client.query('begin');
-    const o = await client.query("update orders set status = 'refunded' where id = $1 and status = 'paid' returning ...", [orderId]);
-    await provider.refund(o.rows[0].charge_id);
+    const claim = await pool.query("update orders set status = 'refund_pending' where id = $1 and status in ('paid','refund_pending') returning ...", [orderId]);
+    await provider.refund(o.charge_id, `refund-order-${orderId}`);   // no transaction open
+    // then: begin; set 'refunded' where still 'refund_pending'; insert the ledger line only if that row changed; commit
```

**Not examined:** timeouts: the app sets no statement, idle-in-transaction or provider timeouts. This sample did not test a provider that never answers. In the planned flow, nothing retries by itself: if the provider call or the final write fails, the order stays `refund_pending` until the same refund request is sent again (shown in the appendix); a real fix would add a sweep for such rows, which is not in the sample.

---

## Checked, nothing found

- **Webhook signature check** (`app/server.ts:10` to `:16`): HMAC-SHA256 over the raw body, compared with `crypto.timingSafeEqual`. A forged delivery got HTTP 401 in the F2 run. Replayed, validly signed events are F2's problem, not the signature's.
- **Database errors on a checked-out connection** (`app/server.ts:21` to `:22`): handlers are attached, so a dropped connection did not crash the process in any run here.
- **SQL built from user input:** every query in `app/*.ts` passes values as `$n` parameters; a search for template-literal queries found none. This is a read of 276 lines and is not a security audit.
- **Order, ledger line and payout job written together** (`app/orders.ts:20` to `:32`): they commit or roll back as one.

## One more observation

`app/server.ts:48` to `:50` swallows every error and logs nothing. In F1 and F4 the failed request leaves no trace anywhere, so the problem would surface later as a customer email or an accounting gap.

## Written quote for the fixes (placeholder)

In a real report this section ends the report. It would list each fix above as separate, optional work, say what each involves (files touched, whether a data migration is needed, how it would be re-tested with the scripts above) and give one written price for the set. Fixes are a separate contract; the buyer can hand the report to their own team. This sample has no number because there is no buyer.

## What this review did not cover

- Anything outside the files in `app/`. No production system, live data or real payment provider was touched: the provider is a stand-in, so real provider behaviour (retries, key lifetimes, error codes) is an assumption.
- Penetration testing, security audit and PCI assessment. A review of this kind is not a security audit.
- Load, performance tuning, backups, replication, failover and schema migrations.
- Authentication and access control. The sample app has none on purpose: any caller can name any `customer_id`. That is security scope, which this review does not cover, and the app must never be deployed.
- Any statement that the code has no other defects. This lists what was found and reproduced within the scope, nothing more.
- Fixes in a real codebase (the offer excludes them; see the appendix).
- The saved outputs are from Node v26.3.0. The whole run was repeated on Node v22.23.1 with the same results; other versions were not run.

---

## Appendix: working fixes (NOT part of the deliverable)

The `fixed/` folder holds a patched copy of the sample app. **It is not part of the review a buyer receives and the review does not include making fixes.** It is included in this sample only so a reader can check that each finding is real and each fix plan works: every script in `repro/` ends `DEFECT REPRODUCED` on `app/` and `OK` on `fixed/`. The full difference is `fixed/app-vs-fixed.diff`; outputs are in `fixed/out/`.

| Finding | Script | Result on `fixed/` | Saved output |
|---|---|---|---|
| F1 | `f1-lost-commit-double-charge.ts` | 1 order, 1 charge | `fixed/out/f1-lost-commit-double-charge.txt` |
| F2 | `f2-webhook-double-credit.ts` | balance 2500, 1 ledger row | `fixed/out/f2-webhook-double-credit.txt` |
| F3 | `f3-welcome-credit-race.ts` | 1 credit | `fixed/out/f3-welcome-credit-race.txt` |
| F4 | `f4-spend-split-transaction.ts` | balance 1000, no unexplained difference | `fixed/out/f4-spend-split-transaction.txt` |
| F5 | `f5-payout-runs-twice.ts` | 1 payout | `fixed/out/f5-payout-runs-twice.txt` |
| F6 | `f6-negative-spend.ts` | the negative amount is refused; the database also refuses a positive 'spend' line; balance 600 | `fixed/out/f6-negative-spend.txt` |
| F7 | `f7-order-qty.ts` | all four quantities refused by the quantity rule before any charge; only the control order (quantity 1) exists | `fixed/out/f7-order-qty.txt` |
| F8 | `f8-float-cents.ts` | 1999, 29, 2000 cents charged | `fixed/out/f8-float-cents.txt` |
| F9 | `f9-refund-holds-transaction.ts` | 0 idle in transaction; the read took 3 ms; both refunds answered 200 | `fixed/out/f9-refund-holds-transaction.txt` |

### Earlier versions of the fixes

The first version of the F1 and F9 fixes passed all the scripts and still had faults that only showed up with a retry or a second request. The seven earlier versions are kept in `repro/`, and the nine extra checks (`repro/x1` to `x9`) are described in [`fixed/README.md`](fixed/README.md).
