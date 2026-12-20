import type pg from 'pg';

type Deps = { pool: pg.Pool };

// Webhook from the payment provider: a customer topped up their wallet.
// POST /webhooks/payments  { id, type: 'topup.succeeded', customer_id, amount_cents }
export async function handleTopup({ pool }: Deps, event: any) {
  if (event.type !== 'topup.succeeded') return { status: 200, body: { ignored: event.type } };
  const client = await pool.connect();
  try {
    await client.query('begin');
    await client.query('update customers set balance_cents = balance_cents + $1 where id = $2', [
      event.amount_cents,
      event.customer_id,
    ]);
    await client.query(
      "insert into ledger (customer_id, kind, amount_cents, ref) values ($1,'topup',$2,$3)",
      [event.customer_id, event.amount_cents, event.id],
    );
    await client.query('commit');
    client.release();
    return { status: 200, body: { credited: event.amount_cents } };
  } catch (err) {
    client.release(err as Error);
    throw err;
  }
}

// POST /customers/:id/welcome-credit
// One $5.00 welcome credit per customer.
export async function welcomeCredit({ pool }: Deps, customerId: number) {
  const client = await pool.connect();
  try {
    await client.query('begin');
    const seen = await client.query(
      "select count(*)::int as n from ledger where customer_id = $1 and kind = 'welcome'",
      [customerId],
    );
    if (seen.rows[0].n > 0) {
      await client.query('rollback');
      client.release();
      return { status: 409, body: { error: 'already claimed' } };
    }
    await client.query("insert into ledger (customer_id, kind, amount_cents) values ($1,'welcome',500)", [
      customerId,
    ]);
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
  const upd = await pool.query(
    'update customers set balance_cents = balance_cents - $1 where id = $2 and balance_cents >= $1 returning balance_cents',
    [amount_cents, customer_id],
  );
  if (!upd.rows[0]) return { status: 402, body: { error: 'insufficient balance' } };
  await pool.query("insert into ledger (customer_id, kind, amount_cents, ref) values ($1,'spend',$2,$3)", [
    customer_id,
    -amount_cents,
    ref,
  ]);
  return { status: 200, body: { balance_cents: upd.rows[0].balance_cents } };
}
