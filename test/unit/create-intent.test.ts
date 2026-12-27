import { afterEach, describe, it, expect, vi } from 'vitest';
import { createMockRequest } from '../helpers/mock-request';
import handler, { config } from '../../functions/create-intent';

const TEST_KEY = 'test_dHar4XY7LxsDOtmnkVtjNVWXLSlXsM';
const RETURN_URL = 'https://shop.example.com/checkout/abc/payment?mollie_return=1';

const CART = {
  id: 'cart_1',
  currency: 'EUR',
  capture_total: 42.5,
  grand_total: 45,
  checkout_url: 'https://shop.example.com/checkout/abc',
};

function swellMock({ cart = CART as object | null, apiKey = TEST_KEY as string | null } = {}) {
  return {
    settings: vi.fn().mockResolvedValue(apiKey ? { mollie: { api_key: apiKey, payment_description: '' } } : {}),
    get: vi.fn().mockResolvedValue(cart),
    post: vi.fn().mockResolvedValue({ id: 'record_1' }),
    put: vi.fn().mockResolvedValue({}),
  };
}

function mollieCreated(body: object = {}) {
  const fetchMock = vi.fn(
    async () =>
      new Response(
        JSON.stringify({
          id: 'tr_WDqYK6vllg',
          status: 'open',
          amount: { currency: 'EUR', value: '42.50' },
          _links: {
            checkout: { href: 'https://www.mollie.com/checkout/select-method/WDqYK6vllg' },
            dashboard: { href: 'https://my.mollie.com/dashboard/org_1/payments/tr_WDqYK6vllg' },
          },
          ...body,
        }),
        { status: 201 },
      ),
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

async function run(swell: ReturnType<typeof swellMock>, intent: object) {
  return handler(
    createMockRequest({
      swell: swell as unknown as SwellAPI,
      data: { intent },
      store: { id: 'smpl', url: 'https://smpl.international' },
    }),
  );
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('create-intent', () => {
  it('is bound to the Mollie extension and returns result or error', () => {
    expect(config.extension).toBe('mollie');
    expect(config.model?.events).toEqual(['after:payment.create_intent']);
    expect(config.model?.fields).toEqual(['result', 'error']);
  });

  it('creates a Mollie payment for the cart total and returns the payment page', async () => {
    const fetchMock = mollieCreated();
    const swell = swellMock();

    const response = await run(swell, { cart_id: 'cart_1' });

    expect(response).toEqual({
      result: {
        id: 'tr_WDqYK6vllg',
        checkout_url: 'https://www.mollie.com/checkout/select-method/WDqYK6vllg',
      },
    });
    expect(swell.get).toHaveBeenCalledWith('/carts/cart_1', { expand: ['items.product', 'items.variant', 'account'] });

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.mollie.com/v2/payments');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({
      amount: { currency: 'EUR', value: '42.50' },
      description: 'Order at smpl.international',
      redirectUrl: RETURN_URL,
      metadata: { cart_id: 'cart_1', store_id: 'smpl' },
    });
  });

  it('sends order lines and addresses when the cart has them', async () => {
    const fetchMock = mollieCreated();
    const cart = {
      ...CART,
      capture_total: 42.5,
      items: [{ quantity: 2, price: 21.25, product: { name: 'Mug', sku: 'MUG-1' } }],
      billing: { first_name: 'Sam', last_name: 'Jansen', address1: 'Damrak 1', city: 'Amsterdam', zip: '1012 LG', country: 'nl' },
      account: { email: 'sam@example.com' },
    };
    await run(swellMock({ cart }), { cart_id: 'cart_1' });

    const body = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(body.lines).toEqual([
      {
        type: 'physical',
        description: 'Mug',
        quantity: 2,
        unitPrice: { currency: 'EUR', value: '21.25' },
        totalAmount: { currency: 'EUR', value: '42.50' },
        sku: 'MUG-1',
      },
    ]);
    expect(body.billingAddress).toEqual({
      email: 'sam@example.com',
      givenName: 'Sam',
      familyName: 'Jansen',
      streetAndNumber: 'Damrak 1',
      postalCode: '1012 LG',
      city: 'Amsterdam',
      country: 'NL',
    });
    expect(body).not.toHaveProperty('shippingAddress');
  });

  it('leaves lines out when they would not add up to the amount', async () => {
    const fetchMock = mollieCreated();
    const cart = { ...CART, items: [{ quantity: 1, price: 30, product: { name: 'Mug' } }] }; // 30 != 42.50
    await run(swellMock({ cart }), { cart_id: 'cart_1' });
    const body = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(body).not.toHaveProperty('lines');
  });

  it('retries without lines and addresses when Mollie rejects them', async () => {
    const bodies: any[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: RequestInit) => {
        const body = JSON.parse(init.body as string);
        bodies.push(body);
        if (body.lines) {
          return new Response(JSON.stringify({ status: 422, detail: 'The billing address is invalid' }), { status: 422 });
        }
        return new Response(
          JSON.stringify({ id: 'tr_WDqYK6vllg', status: 'open', amount: body.amount, _links: { checkout: { href: 'https://mollie.test/pay' } } }),
          { status: 201 },
        );
      }),
    );
    const cart = { ...CART, items: [{ quantity: 1, price: 42.5, product: { name: 'Mug' } }], account: { email: 'sam@example.com' } };
    const response = await run(swellMock({ cart }), { cart_id: 'cart_1' });

    expect(response).toHaveProperty('result.id', 'tr_WDqYK6vllg');
    expect(bodies).toHaveLength(2);
    expect(bodies[1]).not.toHaveProperty('lines');
    expect(bodies[1]).not.toHaveProperty('billingAddress');
  });

  it('records the payment for the safety net', async () => {
    mollieCreated();
    vi.spyOn(Date, 'now').mockReturnValue(new Date('2026-10-02T10:00:00.000Z').getTime());
    const swell = swellMock();
    await run(swell, { cart_id: 'cart_1' });

    expect(swell.post).toHaveBeenCalledWith('/mollie-payments', {
      mollie_id: 'tr_WDqYK6vllg',
      source: 'checkout',
      mode: 'test',
      cart_id: 'cart_1',
      amount: 42.5,
      currency: 'EUR',
      mollie_status: 'open',
      resolution: 'pending',
      amount_display: 'EUR 42.50',
      mollie_url: 'https://my.mollie.com/dashboard/org_1/payments/tr_WDqYK6vllg',
      date_next_check: '2026-10-02T10:15:00.000Z',
    });
  });

  it('still returns the payment page when the record cannot be saved', async () => {
    mollieCreated();
    const swell = swellMock();
    swell.post.mockRejectedValue(new Error('Collection unavailable'));
    const response = await run(swell, { cart_id: 'cart_1' });
    expect(response).toHaveProperty('result.checkout_url');
  });

  it('charges the amount from the cart, not from the browser', async () => {
    const fetchMock = mollieCreated();
    await run(swellMock(), { cart_id: 'cart_1', amount: 1 });
    const body = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(body.amount.value).toBe('42.50');
  });

  it('falls back to the grand total when the cart has no capture total', async () => {
    const fetchMock = mollieCreated();
    await run(swellMock({ cart: { ...CART, capture_total: undefined } }), { cart_id: 'cart_1' });
    const body = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(body.amount.value).toBe('45.00');
  });

  it('saves the payment on the cart, for the shopper who pays again or comes back', async () => {
    mollieCreated();
    const swell = swellMock();
    await run(swell, { cart_id: 'cart_1' });
    expect(swell.put).toHaveBeenCalledWith('/carts/cart_1', {
      billing: { method: 'mollie', intent: { mollie: { id: 'tr_WDqYK6vllg' } } },
    });
  });

  it.each([
    [{}, CART, 'Missing cart.'],
    [{ cart_id: 'cart_1' }, { ...CART, checkout_url: undefined }, 'The cart has no checkout address.'],
  ])('rejects incomplete input %j', async (intent, cart, error) => {
    const fetchMock = mollieCreated();
    await expect(run(swellMock({ cart }), intent)).resolves.toEqual({ error });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('explains a missing API key', async () => {
    const response = await run(swellMock({ apiKey: null }), { cart_id: 'cart_1' });
    expect(response).toEqual({
      error: 'Mollie is not connected. Add your Mollie API key in the Mollie app settings.',
    });
  });

  it('rejects a missing cart or an empty cart total', async () => {
    mollieCreated();
    await expect(run(swellMock({ cart: null }), { cart_id: 'x' })).resolves.toEqual({
      error: 'Cart not found.',
    });
    await expect(
      run(swellMock({ cart: { ...CART, capture_total: 0 } }), { cart_id: 'cart_1' }),
    ).resolves.toEqual({ error: 'There is nothing to pay for this cart.' });
  });

  it("returns Mollie's error message", async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ status: 422, detail: 'The amount is lower than the minimum' }), { status: 422 }),
      ),
    );
    await expect(run(swellMock(), { cart_id: 'cart_1' })).resolves.toEqual({
      error: 'Mollie API 422: The amount is lower than the minimum.',
    });
  });

  it('fails when Mollie returns no payment page', async () => {
    mollieCreated({ _links: {} });
    await expect(run(swellMock(), { cart_id: 'cart_1' })).resolves.toEqual({
      error: "Mollie didn't return a payment page.",
    });
  });
});
