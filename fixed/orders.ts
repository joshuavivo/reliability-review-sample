import type pg from 'pg';
import type { Provider } from './provider.ts';
import { lineTotalCents, isId, KEY_PATTERN } from './money.ts';

type Deps = { pool: pg.Pool; provider: Provider };

// What to answer when the key belongs to an order that is finished, or that a person must look at.
function answerForExisting(o: any, body: any) {
  if (o.customer_id !== body.customer_id || o.sku !== body.sku || o.qty !== body.qty) {
    return { status: 409, body: { error: 'idempotency_key already used for a different request' } };
  }
  if (o.status === 'paid') return { status: 200, body: { order_id: o.id, charged_cents: Number(o.total_cents) } };
  if (o.status === 'needs_review') return { status: 409, body: { error: 'this order needs a person to look at it' } };
  return { status: 409, body: { error: 'the payment is not recorded yet; send the same request again' } };
}

// POST /orders  { customer_id, sku, qty, idempotency_key }
// The client picks one key per purchase and sends the same key on every retry.
// Order of work: reserve the key (a 'pending' order row with the amount), charge that stored amount, mark the row 'paid'.
export async function placeOrder({ pool, provider }: Deps, body: any) {
  const { customer_id, sku, qty, idempotency_key } = body;
  if (!isId(customer_id)) return { status: 400, body: { error: 'customer_id must be a positive whole number' } };
  if (typeof idempotency_key !== 'string' || !KEY_PATTERN.test(idempotency_key)) {
    return { status: 400, body: { error: 'idempotency_key must be 1 to 64 letters, digits, - or _' } };
  }
  if (!Number.isSafeInteger(qty) || qty < 1 || qty > 1000) {
    return { status: 400, body: { error: 'qty must be a whole number from 1 to 1000' } };
  }
  const { rows } = await pool.query('select price_cents from products where sku = $1', [sku]);
  if (!rows[0]) return { status: 404, body: { error: 'no such product' } };
  const quoted = lineTotalCents(rows[0].price_cents, qty);

  // 1. Reserve. The unique (customer_id, idempotency_key) decides which of several simultaneous requests goes on.
  const reserved = await pool.query(
    "insert into orders (customer_id, sku, qty, total_cents, idempotency_key, status) values ($1,$2,$3,$4,$5,'pending') on conflict (customer_id, idempotency_key) do nothing returning id, total_cents",
    [customer_id, sku, qty, quoted, idempotency_key],
  );
  let orderId = reserved.rows[0]?.id;
  let cents = quoted;
  const retry = !reserved.rows[0];
  if (retry) {
    const prev = await pool.query('select id, customer_id, sku, qty, total_cents, status from orders where customer_id = $1 and idempotency_key = $2', [customer_id, idempotency_key]);
    const o = prev.rows[0];
    const same = o.customer_id === customer_id && o.sku === sku && o.qty === qty;
    if (!same || (o.status !== 'pending' && o.status !== 'failed')) return answerForExisting(o, body);
    // The same request again, for an order that is not finished. From here on the amount is the one reserved
    // the first time, whatever the price is now.
    orderId = o.id;
    cents = Number(o.total_cents);
    if (o.status === 'failed') await pool.query("update orders set status = 'pending' where id = $1 and status = 'failed'", [orderId]);
  }

  // 2. Charge, with nothing held open. On a retry, first ask the provider whether the charge already exists
  // (a previous attempt may have been captured and then failed to record, or timed out).
  const key = `${customer_id}:${idempotency_key}`;
  let charge = retry ? await provider.findCharge(key) : null;
  if (!charge) {
    try {
      charge = await provider.charge(customer_id, cents, key);
    } catch (err) {
      // Another request with the same key may have been charged meanwhile: look before giving up.
      charge = await provider.findCharge(key).catch(() => null);
      if (!charge) {
        await pool.query("update orders set status = 'failed' where id = $1 and status = 'pending'", [orderId]);
        throw err;
      }
    }
  }
  if (Number(charge.amount_cents) !== cents) {
    // Charged an amount other than the one reserved: a person has to look at it. The retry gets a 409.
    await pool.query("update orders set status = 'needs_review', charge_id = $2 where id = $1 and status = 'pending'", [orderId, charge.id]);
    return { status: 409, body: { error: 'this order needs a person to look at it' } };
  }

  // 3. Record: mark paid, write the ledger line and the payout job together (once, whoever gets here first).
  const client = await pool.connect();
  try {
    await client.query('begin');
    const paid = await client.query("update orders set status = 'paid', charge_id = $2 where id = $1 and status in ('pending', 'failed') returning id", [orderId, charge.id]);
    if (paid.rows[0]) {
      await client.query(
        "insert into ledger (customer_id, kind, amount_cents, ref) values ($1,'charge',$2,$3)",
        [customer_id, cents, charge.id],
      );
      await client.query("insert into jobs (kind, payload) values ('supplier_payout', $1)", [
        JSON.stringify({ order_id: orderId, amount_cents: cents }),
      ]);
    }
    await client.query('commit');
    client.release();
    if (!paid.rows[0]) {
      // Nothing was changed: someone else recorded this order, or it is in another state. Answer from what is stored.
      const now = await pool.query('select id, customer_id, sku, qty, total_cents, status from orders where id = $1', [orderId]);
      return answerForExisting(now.rows[0], body);
    }
    return { status: retry ? 200 : 201, body: { order_id: orderId, charged_cents: cents } };
  } catch (err) {
    client.release(err as Error);
    throw err;
  }
}

// POST /orders/:id/refund
// Claim the order in one short statement, call the provider with no transaction open, then record the result.
// If the final write fails, the same request can be sent again: the provider key makes the repeat safe.
export async function refundOrder({ pool, provider }: Deps, orderId: number) {
  const claim = await pool.query(
    "update orders set status = 'refund_pending' where id = $1 and status in ('paid', 'refund_pending') returning customer_id, charge_id, total_cents",
    [orderId],
  );
  const o = claim.rows[0];
  if (!o) return { status: 409, body: { error: 'not refundable' } };
  // If this call fails, the order stays 'refund_pending' and the same request can be sent again.
  // (Resetting it to 'paid' here would undo a refund another request has just completed.)
  await provider.refund(o.charge_id, `refund-order-${orderId}`);
  const client = await pool.connect();
  try {
    await client.query('begin');
    const done = await client.query("update orders set status = 'refunded' where id = $1 and status = 'refund_pending' returning id", [orderId]);
    if (done.rows[0]) {
      await client.query(
        "insert into ledger (customer_id, kind, amount_cents, ref) values ($1,'refund',$2,$3)",
        [o.customer_id, o.total_cents, o.charge_id],
      );
    }
    await client.query('commit');
    client.release();
    return { status: 200, body: { refunded: orderId } };
  } catch (err) {
    client.release(err as Error);
    throw err;
  }
}

// GET /orders/:id
export async function getOrder({ pool }: Pick<Deps, 'pool'>, id: number) {
  const { rows } = await pool.query('select id, status, total_cents from orders where id = $1', [id]);
  return rows[0] ? { status: 200, body: rows[0] } : { status: 404, body: { error: 'not found' } };
}
