import type pg from 'pg';
import type { Provider } from './provider.ts';
import { lineTotalCents } from './money.ts';

type Deps = { pool: pg.Pool; provider: Provider };

// A repeat of a request we already saved returns what was saved. The same key with a different request is refused.
function replay(o: any, body: any) {
  if (o.customer_id !== body.customer_id || o.sku !== body.sku || o.qty !== body.qty) {
    return { status: 409, body: { error: 'idempotency_key already used for a different request' } };
  }
  return { status: 200, body: { order_id: o.id, charged_cents: Number(o.total_cents) } };
}

// POST /orders  { customer_id, sku, qty, idempotency_key }
// The client picks one key per purchase and sends the same key on every retry.
export async function placeOrder({ pool, provider }: Deps, body: any) {
  const { customer_id, sku, qty, idempotency_key } = body;
  if (!idempotency_key) return { status: 400, body: { error: 'idempotency_key required' } };
  if (!Number.isSafeInteger(qty) || qty < 1 || qty > 1000) {
    return { status: 400, body: { error: 'qty must be a whole number from 1 to 1000' } };
  }
  const seen = await pool.query('select id, customer_id, sku, qty, total_cents from orders where customer_id = $1 and idempotency_key = $2', [customer_id, idempotency_key]);
  if (seen.rows[0]) return replay(seen.rows[0], body);
  const { rows } = await pool.query('select price_cents from products where sku = $1', [sku]);
  if (!rows[0]) return { status: 404, body: { error: 'no such product' } };
  const cents = lineTotalCents(rows[0].price_cents, qty);

  const charge = await provider.charge(customer_id, cents, `${customer_id}:${idempotency_key}`);

  const client = await pool.connect();
  try {
    await client.query('begin');
    const o = await client.query(
      'insert into orders (customer_id, sku, qty, total_cents, charge_id, idempotency_key) values ($1,$2,$3,$4,$5,$6) on conflict (customer_id, idempotency_key) do nothing returning id',
      [customer_id, sku, qty, cents, charge.id, idempotency_key],
    );
    if (!o.rows[0]) {
      // a retry of an order that already committed: return it, write nothing
      await client.query('rollback');
      client.release();
      const prev = await pool.query('select id, customer_id, sku, qty, total_cents from orders where customer_id = $1 and idempotency_key = $2', [customer_id, idempotency_key]);
      return replay(prev.rows[0], body);
    }
    await client.query(
      "insert into ledger (customer_id, kind, amount_cents, ref) values ($1,'charge',$2,$3)",
      [customer_id, cents, charge.id],
    );
    await client.query("insert into jobs (kind, payload) values ('supplier_payout', $1)", [
      JSON.stringify({ order_id: o.rows[0].id, amount_cents: cents }),
    ]);
    await client.query('commit');
    client.release();
    return { status: 201, body: { order_id: o.rows[0].id, charged_cents: cents } };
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
