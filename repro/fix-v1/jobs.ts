import type pg from 'pg';

export type Mailer = { send(to: string, subject: string): Promise<void> };

// Run one queued job. Called by a timer in production; called directly in tests.
export async function runJobsOnce(pool: pg.Pool, mailer: Mailer): Promise<number> {
  const { rows } = await pool.query("select id, payload from jobs where status = 'queued' order by id limit 1");
  const job = rows[0];
  if (!job) return 0;
  const c = await pool.query('select email from customers where id = $1', [job.payload.customer_id]);
  await mailer.send(c.rows[0].email, `Receipt for order ${job.payload.order_id}`);
  await pool.query("update jobs set status = 'done' where id = $1", [job.id]);
  return 1;
}
