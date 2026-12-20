// Thin client for the payment provider's HTTP API.
export type Provider = ReturnType<typeof providerClient>;

export function providerClient(baseUrl: string) {
  async function call(path: string, body: unknown, key: string) {
    const res = await fetch(baseUrl + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': key },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`provider ${path} -> ${res.status}`);
    return (await res.json()) as { id: string; amount_cents: number };
  }
  return {
    charge: (customerId: number, amountCents: number, key: string) =>
      call('/charges', { customer: customerId, amount_cents: amountCents }, key),
    refund: (chargeId: string, key: string) => call('/refunds', { charge: chargeId }, key),
    payout: (orderId: number, amountCents: number, key: string) => call('/payouts', { order: orderId, amount_cents: amountCents }, key),
  };
}
