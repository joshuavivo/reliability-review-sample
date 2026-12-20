import type pg from 'pg';
import type { Provider } from './provider.ts';

// Run one queued job. Called by a timer in production (one per server process); called directly in tests.
// Job: pay the supplier for an order.
export async function runJobsOnce(pool: pg.Pool, provider: Provider): Promise<number> {
  const { rows } = await pool.query("select id, payload from jobs where status = 'queued' order by id limit 1");
  const job = rows[0];
  if (!job) return 0;
  await provider.payout(job.payload.order_id, job.payload.amount_cents);
  await pool.query("update jobs set status = 'done' where id = $1", [job.id]);
  return 1;
}
