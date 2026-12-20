// Thin client for the payment provider's HTTP API.
export type Provider = ReturnType<typeof providerClient>;

export function providerClient(baseUrl: string) {
  async function call(path: string, body: unknown) {
    const res = await fetch(baseUrl + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`provider ${path} -> ${res.status}`);
    return (await res.json()) as { id: string };
  }
  return {
    charge: (customerId: number, amountCents: number) =>
      call('/charges', { customer: customerId, amount_cents: amountCents }),
    refund: (chargeId: string) => call('/refunds', { charge: chargeId }),
    payout: (orderId: number, amountCents: number) => call('/payouts', { order: orderId, amount_cents: amountCents }),
  };
}
