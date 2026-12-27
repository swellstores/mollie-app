import { afterEach, describe, it, expect, vi } from 'vitest';
import { createMockRequest } from '../helpers/mock-request';
import handler, { config } from '../../functions/get-intent';

const TEST_KEY = 'test_dHar4XY7LxsDOtmnkVtjNVWXLSlXsM';
const ID = 'tr_WDqYK6vllg';
const CART = { id: 'cart_1', currency: 'EUR', capture_total: 42.5, billing: { intent: { mollie: { id: ID } } } };

function mollieAnswers(body: object, status = 200) {
  const fetchMock = vi.fn(async (_url: string) => new Response(JSON.stringify(body), { status }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

async function run(intent: object = { cart_id: 'cart_1' }, cart: object | null = CART) {
  const swell = { settings: vi.fn().mockResolvedValue({ mollie: { api_key: TEST_KEY } }), get: vi.fn().mockResolvedValue(cart) };
  return handler(createMockRequest({ swell: swell as unknown as SwellAPI, data: { intent } }));
}

const PAID = {
  id: ID,
  status: 'paid',
  amount: { currency: 'EUR', value: '42.50' },
  method: 'creditcard',
  metadata: { cart_id: 'cart_1' },
  details: { cardNumber: '6787' },
  _links: { dashboard: { href: 'https://my.mollie.com/…' } },
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('get-intent', () => {
  it('is bound to the Mollie extension', () => {
    expect(config.extension).toBe('mollie');
    expect(config.model?.events).toEqual(['after:payment.get_intent']);
  });

  it("returns the cart's payment with only browser-safe details", async () => {
    const fetchMock = mollieAnswers(PAID);
    await expect(run()).resolves.toEqual({
      result: { id: ID, status: 'paid', matches: true, checkout_url: undefined },
    });
    expect(fetchMock.mock.calls[0][0]).toBe(`https://api.mollie.com/v2/payments/${ID}`);
  });

  it('returns the payment page of an open payment', async () => {
    mollieAnswers({ ...PAID, status: 'open', _links: { checkout: { href: 'https://www.mollie.com/checkout/1' } } });
    await expect(run()).resolves.toMatchObject({
      result: { status: 'open', checkout_url: 'https://www.mollie.com/checkout/1' },
    });
  });

  it.each([
    ['another total', { ...CART, capture_total: 50 }],
    ['another currency', { ...CART, currency: 'USD' }],
  ])('says when the cart now has %s', async (_what, cart) => {
    mollieAnswers(PAID);
    await expect(run(undefined, cart)).resolves.toMatchObject({ result: { matches: false } });
  });

  it.each([undefined, { intent: {} }, { intent: { mollie: { id: 'tr_../../methods' } } }])(
    'returns none for a cart without a Mollie payment (%j), without calling Mollie',
    async (billing) => {
      const fetchMock = mollieAnswers(PAID);
      await expect(run(undefined, { ...CART, billing })).resolves.toEqual({ result: { status: 'none' } });
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it('returns none for a payment this Mollie account does not have', async () => {
    mollieAnswers({ status: 404, detail: 'No payment exists' }, 404);
    await expect(run()).resolves.toEqual({ result: { status: 'none' } });
  });

  it('reports other Mollie errors, so the shopper is not sent to pay twice', async () => {
    mollieAnswers({ status: 503, detail: 'Unavailable' }, 503);
    await expect(run()).resolves.toEqual({ error: 'Mollie API 503: Unavailable.' });
  });

  it('rejects a missing cart', async () => {
    await expect(run({})).resolves.toEqual({ error: 'Missing cart.' });
    await expect(run(undefined, null)).resolves.toEqual({ error: 'Cart not found.' });
  });
});
