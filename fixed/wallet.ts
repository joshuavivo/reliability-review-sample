import type pg from 'pg';
import { isId } from './money.ts';

type Deps = { pool: pg.Pool };

// Webhook from the payment provider: a customer topped up their wallet.
// POST /webhooks/payments  { id, type: 'topup.succeeded', customer_id, amount_cents }
export async function handleTopup({ pool }: Deps, event: any) {
  if (event.type !== 'topup.succeeded') return { status: 200, body: { ignored: event.type } };
  const client = await pool.connect();
  try {
    await client.query('begin');
    const fresh = await client.query(
      "insert into ledger (customer_id, kind, amount_cents, ref) values ($1,'topup',$2,$3) on conflict (ref) where kind = 'topup' do nothing returning id",
      [event.customer_id, event.amount_cents, event.id],
    );
    if (fresh.rows[0]) {
      await client.query('update customers set balance_cents = balance_cents + $1 where id = $2', [
        event.amount_cents,
        event.customer_id,
      ]);
    }
    await client.query('commit');
    client.release();
    return { status: 200, body: { credited: fresh.rows[0] ? event.amount_cents : 0 } };
  } catch (err) {
    client.release(err as Error);
    throw err;
  }
}

// POST /customers/:id/welcome-credit
// One $5.00 welcome credit per customer.
export async function welcomeCredit({ pool }: Deps, customerId: number) {
  if (!isId(customerId)) return { status: 400, body: { error: 'customer_id must be a positive whole number' } };
  const client = await pool.connect();
  try {
    await client.query('begin');
    const ins = await client.query(
      "insert into ledger (customer_id, kind, amount_cents) values ($1,'welcome',500) on conflict (customer_id) where kind = 'welcome' do nothing returning id",
      [customerId],
    );
    if (!ins.rows[0]) {
      await client.query('rollback');
      client.release();
      return { status: 409, body: { error: 'already claimed' } };
    }
    await client.query('update customers set balance_cents = balance_cents + 500 where id = $1', [customerId]);
    await client.query('commit');
    client.release();
    return { status: 200, body: { credited: 500 } };
  } catch (err) {
    client.release(err as Error);
    throw err;
  }
}

// POST /wallet/spend  { customer_id, amount_cents, ref }
// Take money out of the wallet, then write the ledger line for it.
export async function spend({ pool }: Deps, body: any) {
  const { customer_id, amount_cents, ref } = body;
  if (!isId(customer_id)) return { status: 400, body: { error: 'customer_id must be a positive whole number' } };
  if (!Number.isSafeInteger(amount_cents) || amount_cents <= 0) {
    return { status: 400, body: { error: 'amount_cents must be a positive whole number' } };
  }
  const client = await pool.connect();
  try {
    await client.query('begin');
    const upd = await client.query(
      'update customers set balance_cents = balance_cents - $1 where id = $2 and balance_cents >= $1 returning balance_cents',
      [amount_cents, customer_id],
    );
    if (!upd.rows[0]) {
      await client.query('rollback');
      client.release();
      return { status: 402, body: { error: 'insufficient balance' } };
    }
    await client.query("insert into ledger (customer_id, kind, amount_cents, ref) values ($1,'spend',$2,$3)", [
      customer_id,
      -amount_cents,
      ref,
    ]);
    await client.query('commit');
    client.release();
    return { status: 200, body: { balance_cents: upd.rows[0].balance_cents } };
  } catch (err) {
    client.release(err as Error);
    throw err;
  }
}
