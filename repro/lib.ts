// Shared harness for the repro scripts. Not part of the app.
// Starts: a fake payment provider, a pg-fault-proxy in front of PostgreSQL, the app under test.
import http from 'node:http';
import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { createProxy } from 'pg-fault-proxy';

export const TARGET = process.env.TARGET ?? 'app'; // 'app' (as reviewed) or 'fixed'
export const TARGET_DIR = process.env.TARGET_DIR; // optional: run the scripts against another copy of the fixed code
export const LABEL = TARGET + (TARGET_DIR ? ` (earlier version of the fix: ${path.basename(TARGET_DIR)})` : '');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const PGPORT = Number(process.env.PGPORT ?? 55455);
export const SECRET = 'whsec_sample_not_a_real_secret';

// Fake payment provider. Honours an Idempotency-Key header the way many providers document one.
export function startProvider() {
  const state = { charges: [] as any[], refunds: [] as any[], payouts: [] as any[], failRefundOnCall: 0, refundCalls: 0, slowFirstChargeResponseMs: 0, chargeCalls: 0, failNextCharge: false, chargeAmountOverride: 0, delayMs: 0, keys: new Map<string, any>() };
  const server = http.createServer(async (req, res) => {
    if (req.method === 'GET' && req.url?.startsWith('/charges/by-key/')) {
      // lookup of a charge by the idempotency key it was created with
      const found = state.keys.get(decodeURIComponent(req.url.slice('/charges/by-key/'.length)));
      res.writeHead(found ? 200 : 404, { 'content-type': 'application/json' });
      return res.end(JSON.stringify(found ?? {}));
    }
    let raw = '';
    for await (const c of req) raw += c;
    const body = JSON.parse(raw || '{}');
    if (state.delayMs) await new Promise((r) => setTimeout(r, state.delayMs));
    if (req.url === '/charges' && state.failNextCharge) { state.failNextCharge = false; res.writeHead(500); return res.end('{}'); }
    if (req.url === '/refunds' && ++state.refundCalls === state.failRefundOnCall) { res.writeHead(500); return res.end('{}'); }
    const key = req.headers['idempotency-key'] as string | undefined;
    if (key && state.keys.has(key)) {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify(state.keys.get(key)));
    }
    const kind = req.url === '/charges' ? 'ch_' : req.url === '/payouts' ? 'po_' : 're_';
    const list = kind === 'ch_' ? state.charges : kind === 'po_' ? state.payouts : state.refunds;
    const rec: any = { id: kind + (list.length + 1), ...body };
    if (kind === 'ch_' && state.chargeAmountOverride) { rec.amount_cents = state.chargeAmountOverride; state.chargeAmountOverride = 0; }
    list.push(rec);
    if (key) state.keys.set(key, rec);
    if (req.url === '/charges' && ++state.chargeCalls === 1 && state.slowFirstChargeResponseMs) await new Promise((r) => setTimeout(r, state.slowFirstChargeResponseMs));
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(rec));
  });
  return new Promise<{ state: typeof state; url: string; close: () => Promise<void> }>((resolve) =>
    server.listen(0, '127.0.0.1', () =>
      resolve({
        state,
        url: `http://127.0.0.1:${(server.address() as any).port}`,
        close: () => new Promise<void>((r) => { server.closeAllConnections(); server.close(() => r()); }),
      }),
    ),
  );
}

export async function setup(name: string, opts: { poolMax?: number } = {}) {
  const db = `r_${name}_${TARGET}`.replace(/\W/g, '_');
  const admin = new pg.Client({ host: '127.0.0.1', port: PGPORT, user: 'postgres', database: 'postgres' });
  admin.on('error', () => {});
  await admin.connect();
  await admin.query(`drop database if exists ${db} with (force)`);
  await admin.query(`create database ${db}`);
  const direct = new pg.Pool({ host: '127.0.0.1', port: PGPORT, user: 'postgres', database: db, max: 3 });
  direct.on('error', () => {});
  await direct.query(fs.readFileSync(path.join(TARGET_DIR ?? path.join(root, TARGET), 'schema.sql'), 'utf8'));
  await direct.query("insert into customers (id, email, balance_cents) values (1,'ana@example.test',0),(2,'ben@example.test',1000),(3,'cy@example.test',0)");
  const cents = TARGET === 'fixed';
  await direct.query(
    cents
      ? "insert into products (sku,name,price_cents) values ('mug','Mug',1999),('sticker','Sticker',29),('poster','Poster',2000)"
      : "insert into products (sku,name,price) values ('mug','Mug',19.99),('sticker','Sticker',0.29),('poster','Poster',20.00)",
  );
  const proxy = await createProxy({ target: { host: '127.0.0.1', port: PGPORT } });
  const pool = new pg.Pool({ host: '127.0.0.1', port: proxy.port, user: 'postgres', database: db, max: opts.poolMax ?? 10 });
  pool.on('error', () => {});
  const provider = await startProvider();
  const { createApp } = await import(path.join(TARGET_DIR ?? path.join(root, TARGET), 'server.ts'));
  const jobs = await import(path.join(TARGET_DIR ?? path.join(root, TARGET), 'jobs.ts'))
  const { providerClient } = await import(path.join(TARGET_DIR ?? path.join(root, TARGET), 'provider.ts'));
  const app = createApp({ pool, providerUrl: provider.url, webhookSecret: SECRET });
  await new Promise<void>((r) => app.listen(0, '127.0.0.1', () => r()));
  const base = `http://127.0.0.1:${(app.address() as any).port}`;

  async function req(method: string, p: string, body?: unknown, headers: Record<string, string> = {}) {
    const raw = body === undefined ? undefined : JSON.stringify(body);
    const r = await fetch(base + p, { method, body: raw, headers: { 'content-type': 'application/json', ...headers } });
    return { status: r.status, body: await r.json().catch(() => null) };
  }
  async function reqRaw(p: string, raw: string, headers: Record<string, string> = {}) {
    const r = await fetch(base + p, { method: 'POST', body: raw, headers: { 'content-type': 'application/json', ...headers } });
    return { status: r.status, body: await r.json().catch(() => null) };
  }
  return {
    reqRaw, db, pool, direct, proxy, provider, jobs, req, providerFor: () => providerClient(provider.url),
    sql: async (q: string, params: unknown[] = []) => (await direct.query(q, params)).rows,
    signed: (event: unknown) => {
      const raw = JSON.stringify(event);
      return { raw, sig: crypto.createHmac('sha256', SECRET).update(raw).digest('hex') };
    },
    async close() {
      app.closeAllConnections(); app.close();
      await proxy.close().catch(() => {});
      await pool.end().catch(() => {});
      await direct.end();
      await provider.close();
      await admin.query(`drop database if exists ${db} with (force)`);
      await admin.end();
    },
  };
}

export function say(s = '') { console.log(s); }
// defectReproduced: the failure was seen. setupOk: the script's own setup and the positive evidence it needs ran as intended;
// without that, a refused or broken setup would print OK, so the result is INCONCLUSIVE instead (and run.sh counts it as unexpected).
export function verdict(defectReproduced: boolean, setupOk = true) {
  say();
  if (!setupOk) { say('RESULT: INCONCLUSIVE (the setup did not run as intended)'); return; }
  say(defectReproduced ? 'RESULT: DEFECT REPRODUCED' : 'RESULT: OK (defect not present)');
}
