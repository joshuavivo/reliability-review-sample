# Not part of the deliverable

A review does not include making fixes. This folder is a patched copy of the fictional sample app, kept only so a reader can check that each finding in `../REPORT.md` is real and each fix plan works. `app-vs-fixed.diff` is the full difference; `out/` holds the saved outputs of the same scripts run against this code, and `out/earlier-versions/` the outputs of the checks run against the earlier versions in `../repro/`.

## Four faults in earlier versions of the F1 and F9 fixes

The first version of the fixes passed all the scripts and still had faults that only showed up when a retry or a second request was added. Each was reproduced before it was fixed. The three earlier versions are kept (`repro/fix-v1/` to `repro/fix-v3/`) so the outputs can be re-run. They show that a fix passing the original script is not yet a finished fix.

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
