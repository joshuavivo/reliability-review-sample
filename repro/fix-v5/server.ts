import http from 'node:http';
import crypto from 'node:crypto';
import type pg from 'pg';
import { providerClient } from './provider.ts';
import { placeOrder, refundOrder, getOrder } from './orders.ts';
import { handleTopup, welcomeCredit, spend } from './wallet.ts';

export type AppOptions = { pool: pg.Pool; providerUrl: string; webhookSecret: string };

function signatureOk(raw: string, header: string | undefined, secret: string): boolean {
  if (!header) return false;
  const want = crypto.createHmac('sha256', secret).update(raw).digest('hex');
  const a = Buffer.from(want);
  const b = Buffer.from(header);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function createApp(opts: AppOptions): http.Server {
  const { pool, webhookSecret } = opts;
  const provider = providerClient(opts.providerUrl);
  pool.on('error', () => {}); // idle-client errors must not crash the process
  pool.on('connect', (c) => c.on('error', () => {})); // nor errors on a checked-out client

  return http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const send = (r: { status: number; body: unknown }) => {
      res.writeHead(r.status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(r.body));
    };
    try {
      const url = new URL(req.url ?? '/', 'http://x');
      const body = raw ? JSON.parse(raw) : {};
      const m = (re: RegExp) => url.pathname.match(re);
      if (req.method === 'POST' && url.pathname === '/orders') return send(await placeOrder({ pool, provider }, body));
      if (req.method === 'POST' && url.pathname === '/wallet/spend') return send(await spend({ pool }, body));
      if (req.method === 'POST' && url.pathname === '/webhooks/payments') {
        if (!signatureOk(raw, req.headers['x-signature'] as string | undefined, webhookSecret)) {
          return send({ status: 401, body: { error: 'bad signature' } });
        }
        return send(await handleTopup({ pool }, body));
      }
      let g;
      if (req.method === 'POST' && (g = m(/^\/orders\/(\d+)\/refund$/))) return send(await refundOrder({ pool, provider }, +g[1]));
      if (req.method === 'POST' && (g = m(/^\/customers\/(\d+)\/welcome-credit$/))) return send(await welcomeCredit({ pool }, +g[1]));
      if (req.method === 'GET' && (g = m(/^\/orders\/(\d+)$/))) return send(await getOrder({ pool }, +g[1]));
      send({ status: 404, body: { error: 'not found' } });
    } catch (err) {
      send({ status: 500, body: { error: 'internal error' } });
    }
  });
}
