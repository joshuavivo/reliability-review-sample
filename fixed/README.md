# Not part of the deliverable

A review does not include making fixes. This folder is a patched copy of the fictional sample app, kept only so a reader can check that each finding in `../REPORT.md` is real and each fix plan works. `app-vs-fixed.diff` is the full difference; `out/` holds the saved outputs of the same scripts run against this code, and `out/earlier-versions/` the outputs of the checks run against the earlier versions in `../repro/`.

## Eight faults in earlier versions of the F1 and F9 fixes

The first version of the fixes passed all the scripts and still had faults that only showed up when a retry or a second request was added. Each was reproduced before it was fixed. The seven earlier versions are kept (`repro/fix-v1/` to `repro/fix-v7/`) so the outputs can be re-run. They show that a fix passing the original script is not yet a finished fix.

**A reused key with a different request.** The first version returned the stored order's id but recomputed the amount from the new request: the key was reused with quantity 3 after quantity 1, the answer was 200 with 6000 cents, and only 2000 cents had been charged. Output from the first version, `fixed/out/earlier-versions/x1-reused-key.txt`:

```
target: fixed (earlier version of the fix: fix-v1)
request 1 (key-A, qty 1) -> HTTP 201 {"order_id":1,"charged_cents":2000}
request 2 (key-A again, qty 3) -> HTTP 200 {"order_id":1,"charged_cents":6000}
request 3 (key-A again, qty 1, a true repeat) -> HTTP 200 {"order_id":1,"charged_cents":2000}
charges at the provider: 1 (2000 cents); orders in database: 1

RESULT: DEFECT REPRODUCED
```

After the correction (stored result returned; a reused key with a different request refused), `fixed/out/x1-reused-key.txt`:

```
target: fixed
request 1 (key-A, qty 1) -> HTTP 201 {"order_id":1,"charged_cents":2000}
request 2 (key-A again, qty 3) -> HTTP 409 {"error":"idempotency_key already used for a different request"}
request 3 (key-A again, qty 1, a true repeat) -> HTTP 200 {"order_id":1,"charged_cents":2000}
charges at the provider: 1 (2000 cents); orders in database: 1

RESULT: OK (defect not present)
```

**A refund that is stranded.** In the first version, when the final database write failed after the provider had refunded, the order stayed `refund_pending` and every later request got 409. Output from the first version, `fixed/out/earlier-versions/x2-refund-final-write-fails.txt`:

```
target: fixed (earlier version of the fix: fix-v1)
refund attempt 1 -> HTTP 500 {"error":"internal error"}   (fault fired: true)
refunds sent by the provider so far: 1
refund attempt 2 -> HTTP 409 {"error":"not refundable"}
provider refunds = 1; order status = refund_pending; refund ledger rows = 0

RESULT: DEFECT REPRODUCED
```

After the correction (the claim accepts `refund_pending`, the provider key makes the repeat safe, the ledger line is written only once), `fixed/out/x2-refund-final-write-fails.txt`:

```
target: fixed
refund attempt 1 -> HTTP 500 {"error":"internal error"}   (fault fired: true)
refunds sent by the provider so far: 1
refund attempt 2 -> HTTP 200 {"refunded":1}
provider refunds = 1; order status = refunded; refund ledger rows = 1

RESULT: OK (defect not present)
```

What the correction does not do: nothing retries by itself. A person or client has to send the refund request again.

**Two refund requests at once, one provider call fails.** The second version reset the order to `paid` when its provider call failed. If another request had just completed the refund, that reset undid it: the provider had refunded, the ledger had no refund line, and the order read `paid`. Output from the second version, `fixed/out/earlier-versions/x3-concurrent-refund-one-fails.txt`:

```
target: fixed (earlier version of the fix: fix-v2)
two simultaneous refund requests -> HTTP 200 and HTTP 500
provider refunds = 1; order status = paid; refund ledger rows = 0

RESULT: DEFECT REPRODUCED
```

After the correction (a failed provider call leaves the order `refund_pending` instead of resetting it), `fixed/out/x3-concurrent-refund-one-fails.txt`:

```
target: fixed
two simultaneous refund requests -> HTTP 200 and HTTP 500
provider refunds = 1; order status = refunded; refund ledger rows = 1

RESULT: OK (defect not present)
```

**One idempotency key shared by every customer.** The third version of the F1 fix looked the key up across all customers. Two customers who chose the same key (for example `order-1`) collided: the second was refused with a 409 for a purchase that was theirs. Output from the third version, `fixed/out/earlier-versions/x4-key-scope.txt`:

```
target: fixed (earlier version of the fix: fix-v3)
customer 1, key order-1 -> HTTP 201 {"order_id":1,"charged_cents":2000}
customer 2, the same key order-1, a different purchase -> HTTP 409 {"error":"idempotency_key already used for a different request"}
customer 1 repeats its own request -> HTTP 200 {"order_id":1,"charged_cents":2000}
charges at the provider: 1 (2000 cents); orders in database: 1

RESULT: DEFECT REPRODUCED
```

After the correction (the key is unique per customer, and the key sent to the provider is built from the customer and the key), `fixed/out/x4-key-scope.txt`:

```
target: fixed
customer 1, key order-1 -> HTTP 201 {"order_id":1,"charged_cents":2000}
customer 2, the same key order-1, a different purchase -> HTTP 201 {"order_id":2,"charged_cents":1999}
customer 1 repeats its own request -> HTTP 200 {"order_id":1,"charged_cents":2000}
charges at the provider: 2 (2000, 1999 cents); orders in database: 2

RESULT: OK (defect not present)
```

**Two simultaneous requests with the same key and different quantities.** The fourth version looked the key up, then charged, then inserted the order with `on conflict do nothing`. Two requests with the same customer and key arriving together could both pass the look-up. The provider, which dedupes on the key, charged once for the request it saw first; the database kept the order of whichever request inserted first. Here the provider charged 2000 cents for quantity 1 and the order saved says quantity 3, 6000 cents, paid. Output from the fourth version, `fixed/out/earlier-versions/x5-same-key-different-body-at-once.txt`:

```
target: fixed (earlier version of the fix: fix-v4)
request A (qty 1) -> HTTP 409 {"error":"idempotency_key already used for a different request"}
request B (qty 3) -> HTTP 201 {"order_id":1,"charged_cents":6000}
charges at the provider: 1 (2000 cents)
order saved: qty 3, total 6000 cents, status paid
provider fails the charge: HTTP 500; the same request sent again: HTTP 201 {"order_id":3,"charged_cents":1999}
charges made for that purchase: 1

RESULT: DEFECT REPRODUCED
```

After the correction (reserve the key by inserting a `pending` order first, charge only if that insert won, check the amount the provider returns, then mark the row paid), `fixed/out/x5-same-key-different-body-at-once.txt`:

```
target: fixed
request A (qty 1) -> HTTP 201 {"order_id":1,"charged_cents":2000}
request B (qty 3) -> HTTP 409 {"error":"idempotency_key already used for a different request"}
charges at the provider: 1 (2000 cents)
order saved: qty 1, total 2000 cents, status paid
provider fails the charge: HTTP 500; the same request sent again: HTTP 200 {"order_id":3,"charged_cents":1999}
charges made for that purchase: 1

RESULT: OK (defect not present)
```

**A retry after a refused charge used the new price.** The fifth version took a `failed` row back to `pending` and then charged a freshly computed amount. The first charge was refused; the product's price changed from 2000 to 2500 cents; the same request sent again was charged 2500 cents while the saved order said 2000. Output from the fifth version, `fixed/out/earlier-versions/x6-price-changes-between-attempts.txt`:

```
target: fixed (earlier version of the fix: fix-v5)
attempt 1 (poster at 2000 cents, the provider refuses) -> HTTP 500
the price of the poster is now 2500 cents
attempt 2 (same request) -> HTTP 201 {"order_id":1,"charged_cents":2500}
charged at the provider: 2500 cents; order saved: total 2000 cents, status paid

RESULT: DEFECT REPRODUCED
```

After the correction (a retry always uses the amount stored on the reserved row), `fixed/out/x6-price-changes-between-attempts.txt`:

```
target: fixed
attempt 1 (poster at 2000 cents, the provider refuses) -> HTTP 500
the price of the poster is now 2500 cents
attempt 2 (same request) -> HTTP 200 {"order_id":1,"charged_cents":2000}
charged at the provider: 2000 cents; order saved: total 2000 cents, status paid

RESULT: OK (defect not present)
```

The choice made here: "charge the stored amount" over "refuse with a 409 if the amount differs" because the stored amount is what the customer was shown on the first attempt, and the provider's key must keep seeing one amount.

**A captured charge that was never recorded.** In the fifth version, if the card was charged and then recording the order failed (here, the database connection was cut), the row stayed `pending` and every retry got a 409: the customer was charged and had no order. The same happened on an amount mismatch. Output from the fifth version, `fixed/out/earlier-versions/x7-charge-captured-retry-completes.txt`:

```
target: fixed (earlier version of the fix: fix-v5)
attempt 1 -> HTTP 500 {"error":"internal error"}   (fault fired: true); charges so far: 1
retry of the same request -> HTTP 409 {"error":"a request with this key is still in progress; send it again shortly"}
charges at the provider: 1; order status: pending; ledger charge rows: 0; payout jobs: 0
provider charged the wrong amount: HTTP 500; order status: pending; the retry -> HTTP 409; extra charges by the retry: 0

RESULT: DEFECT REPRODUCED
```

After the correction (a retry asks the provider for the charge by its key and, if it exists for the reserved amount, completes the order once; a charge for another amount sets the terminal status `needs_review`), `fixed/out/x7-charge-captured-retry-completes.txt`:

```
target: fixed
attempt 1 -> HTTP 500 {"error":"internal error"}   (fault fired: true); charges so far: 1
retry of the same request -> HTTP 200 {"order_id":1,"charged_cents":1999}
charges at the provider: 1; order status: paid; ledger charge rows: 1; payout jobs: 1
provider charged the wrong amount: HTTP 409; order status: needs_review; the retry -> HTTP 409; extra charges by the retry: 0

RESULT: OK (defect not present)
```

**A success answer for an order that was marked failed.** In the sixth version, two identical requests arrived together and the provider refused one of the two calls. The request that was refused marked the row `failed` while the other request's call, with the same key, had succeeded; the other request's final update then matched no row, and it returned success anyway. One client was told the order succeeded, the provider held one charge, and the order row said `failed`, with no ledger line and no payout job. Output from the sixth version, `fixed/out/earlier-versions/x8-identical-at-once-one-refused.txt`:

```
target: fixed (earlier version of the fix: fix-v6)
charges at the provider: 1; order status: failed; ledger charge rows: 0; payout jobs: 0
some client was told the order succeeded: yes; the payment is recorded: no

RESULT: DEFECT REPRODUCED
```

After the correction (a refused request looks for a charge under the key before marking the row `failed`; the final update accepts `pending` or `failed`; and when it changes no row the answer is read from the stored order, so success is reported only when the payment is recorded), `fixed/out/x8-identical-at-once-one-refused.txt`:

```
target: fixed
charges at the provider: 1; order status: paid; ledger charge rows: 1; payout jobs: 1
some client was told the order succeeded: yes; the payment is recorded: yes

RESULT: OK (defect not present)
```

## Request identifiers

The provider key is built as `customer_id:idempotency_key` and the fix did not check either part, so a probe tried to make two different customer and key pairs collide at the provider; it could not, because the order is reserved in the database before the provider is called and a malformed customer id fails there. The fix now answers 400 unless `customer_id` is a positive safe integer and the key matches `/^[A-Za-z0-9_-]{1,64}$/`, in the order, wallet spend and welcome credit paths, and check `repro/x9` shows the earlier version accepted a text customer id with a space, a key with a colon, an object and a 2000-character key (`fixed/out/earlier-versions/x9-request-identifiers.txt`, then `fixed/out/x9-request-identifiers.txt`).

## Limits of the sample's fix

- (a) Two requests can work on the same reserved order at the same time. The fix makes the outcome correct for the cases checked (`repro/x5` to `x8`), but a production version would give each attempt a lease, so that only its owner can change the row.
- (b) A retry after a failed charge charges the price stored at the first attempt, by design. A production version would expire a reservation after a short window and quote again.
- (c) Nothing completes a `pending` order unless the client sends the request again. A production version needs a reconciliation job. A `needs_review` order waits for a person.
- (d) The lookup of a charge by its key assumes the real provider offers one, and that it handles two simultaneous calls with the same key safely; the stand-in provider does both.

Scoping exactly this kind of work is what the fix quote at the end of a real review is for.
