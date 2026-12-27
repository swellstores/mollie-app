import { describe, it, expect } from 'vitest';
import { onPay, onReturn, toBilling, type CartPayment, type PaymentStatus } from '../../components/lib/checkout';

const payment = (status: PaymentStatus, matches = true): CartPayment => ({
  id: 'tr_1',
  status,
  matches,
  checkout_url: 'https://www.mollie.com/checkout/1',
});

describe('onPay', () => {
  it('starts a payment when the cart has none', () => {
    expect(onPay({ status: 'none' })).toEqual({ kind: 'pay' });
  });

  it.each(['paid', 'authorized'] as const)('places the order without paying again when it is already %s', (status) => {
    expect(onPay(payment(status))).toEqual({ kind: 'order', id: 'tr_1' });
  });

  it('goes back to a payment that is still open', () => {
    expect(onPay(payment('open'))).toEqual({ kind: 'pay', url: 'https://www.mollie.com/checkout/1' });
  });

  it("doesn't charge twice while a payment is being processed", () => {
    expect(onPay(payment('pending')).kind).toBe('stop');
  });

  it.each(['canceled', 'expired', 'failed'] as const)('starts a new payment after %s', (status) => {
    expect(onPay(payment(status))).toEqual({ kind: 'pay' });
  });

  it.each(['open', 'pending', 'paid'] as const)('starts a new payment when the %s one is for another amount', (status) => {
    expect(onPay(payment(status, false))).toEqual({ kind: 'pay' });
  });
});

describe('onReturn', () => {
  it.each(['paid', 'authorized'] as const)('places the order when %s', (status) => {
    expect(onReturn(payment(status))).toEqual({ kind: 'order', id: 'tr_1' });
  });

  it("doesn't place the order when the cart changed after paying", () => {
    expect(onReturn(payment('paid', false))).toEqual({
      kind: 'stop',
      message: "Your cart changed after you paid, so your order wasn't placed. Contact the store before you pay again.",
    });
  });

  it.each([
    ['open', "The payment wasn't completed. You can try again."],
    ['canceled', 'The payment was canceled. You can try again, or choose another payment method.'],
    ['expired', 'The payment expired. You can try again.'],
    ['failed', 'The payment failed. You can try again, or choose another payment method.'],
    [
      'pending',
      "Your payment is being processed. You'll receive an order confirmation by email once it's complete.",
    ],
  ] as const)('tells the shopper what happened after %s', (status, message) => {
    expect(onReturn(payment(status))).toEqual({ kind: 'stop', message });
  });
});

it('gives checkout the payment id under the method and the provider', () => {
  expect(toBilling('tr_1')).toEqual({ mollie: { token: 'tr_1' }, intent: { mollie: { id: 'tr_1' } } });
});
