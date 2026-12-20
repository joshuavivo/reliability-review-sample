// F5: two workers (or two overlapping timer runs) pick up the same payout job and pay the supplier twice.
import { setup, say, verdict, LABEL } from './lib.ts';
const t = await setup('f5');
say(`target: ${LABEL}`);

const placed = await t.req('POST', '/orders', { customer_id: 1, sku: 'poster', qty: 1, idempotency_key: 'k-payout' });
t.provider.state.delayMs = 300; // the provider takes a moment, as real ones do
const provider = t.providerFor();
const runs = await Promise.all([t.jobs.runJobsOnce(t.pool, provider), t.jobs.runJobsOnce(t.pool, provider)]);
say(`two workers started together: jobs picked up = ${runs.join(' and ')}`);
const payouts = t.provider.state.payouts;
say(`payouts sent to the supplier for one order: ${payouts.length}  (${payouts.map((p: any) => p.amount_cents + ' cents').join(', ')})`);
const [j] = await t.sql('select status from jobs where id = 1');
say(`job status = ${j.status}`);
verdict(payouts.length > 1, placed.status === 201 && payouts.length >= 1 && runs.some((n: number) => n === 1));
await t.close();
