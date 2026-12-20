import type pg from 'pg';
import type { Provider } from './provider.ts';
import { lineTotal, toCents } from './money.ts';

type Deps = { pool: pg.Pool; provider: Provider };

// POST /orders  { customer_id, sku, qty }
// Charge the card, then record the order, the ledger line and the supplier payout job.
export async function placeOrder({ pool, provider }: Deps, body: any) {
  const { customer_id, sku, qty } = body;
  const { rows } = await pool.query('select price from products where sku = $1', [sku]);
  if (!rows[0]) return { status: 404, body: { error: 'no such product' } };
  const total = lineTotal(rows[0].price, qty);
  const cents = toCents(total);

  const charge = await provider.charge(customer_id, cents);

  const client = await pool.connect();
  try {
    await client.query('begin');
    const o = await client.query(
      'insert into orders (customer_id, sku, qty, total, charge_id) values ($1,$2,$3,$4,$5) returning id',
      [customer_id, sku, qty, total, charge.id],
    );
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
// Flip the order to refunded, ask the provider to refund, write the ledger line.
export async function refundOrder({ pool, provider }: Deps, orderId: number) {
  const client = await pool.connect();
  try {
    await client.query('begin');
    const o = await client.query(
      "update orders set status = 'refunded' where id = $1 and status = 'paid' returning customer_id, charge_id, total",
      [orderId],
    );
    if (!o.rows[0]) {
      await client.query('rollback');
      client.release();
      return { status: 409, body: { error: 'not refundable' } };
    }
    await provider.refund(o.rows[0].charge_id);
    await client.query(
      "insert into ledger (customer_id, kind, amount_cents, ref) values ($1,'refund',$2,$3)",
      [o.rows[0].customer_id, toCents(o.rows[0].total), o.rows[0].charge_id],
    );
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
  const { rows } = await pool.query('select id, status, total from orders where id = $1', [id]);
  return rows[0] ? { status: 200, body: rows[0] } : { status: 404, body: { error: 'not found' } };
}
