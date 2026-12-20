import type pg from 'pg';
import type { Provider } from './provider.ts';

// Run one queued job. Called by a timer in production (one per server process); called directly in tests.
// Job: pay the supplier for an order.
export async function runJobsOnce(pool: pg.Pool, provider: Provider): Promise<number> {
  // Claim one job; a second worker skips rows another worker has locked.
  const { rows } = await pool.query(
    "update jobs set status = 'running' where id = (select id from jobs where status = 'queued' order by id limit 1 for update skip locked) returning id, payload",
  );
  const job = rows[0];
  if (!job) return 0;
  try {
    await provider.payout(job.payload.order_id, job.payload.amount_cents, `payout-order-${job.payload.order_id}`);
  } catch (err) {
    await pool.query("update jobs set status = 'queued' where id = $1", [job.id]);
    throw err;
  }
  await pool.query("update jobs set status = 'done' where id = $1", [job.id]);
  return 1;
}
