// Browser-safe helpers for the checkout component. No secrets, no server imports.

/** Added to the return address by functions/create-intent.ts, so checkout hands the return to the component. */
export const RETURN_PARAM = 'mollie_return';

export type PaymentStatus = 'open' | 'pending' | 'authorized' | 'paid' | 'canceled' | 'expired' | 'failed';

/** The cart's Mollie payment, from functions/get-intent.ts. `none` when the shopper hasn't started one. */
export type CartPayment =
  | { status: 'none' }
  | {
      id: string;
      status: PaymentStatus;
      /** The payment is for what the cart costs now. */
      matches: boolean;
      /** Mollie's payment page, while the shopper can still pay there. */
      checkout_url?: string;
    };

export type NextStep =
  | { kind: 'order'; id: string }
  | { kind: 'pay'; url?: string }
  | { kind: 'stop'; message: string };

/** What the Pay button does, given the payment the cart already has: never charge the shopper twice. */
export function onPay(payment: CartPayment): NextStep {
  if (payment.status === 'none' || !payment.matches) return { kind: 'pay' };
  switch (payment.status) {
    case 'paid':
    case 'authorized':
      return { kind: 'order', id: payment.id };
    case 'pending':
      return { kind: 'stop', message: PROCESSING };
    case 'open':
      return { kind: 'pay', url: payment.checkout_url };
    default:
      return { kind: 'pay' };
  }
}

const PROCESSING = "Your payment is being processed. You'll receive an order confirmation by email once it's complete.";

/** What happens when the shopper comes back from Mollie: place the order, or tell them what went wrong. */
export function onReturn(payment: CartPayment): NextStep {
  switch (payment.status) {
    case 'paid':
    case 'authorized':
      return payment.matches
        ? { kind: 'order', id: payment.id }
        : {
            kind: 'stop',
            message: "Your cart changed after you paid, so your order wasn't placed. Contact the store before you pay again.",
          };
    case 'pending':
      return { kind: 'stop', message: PROCESSING };
    case 'canceled':
      return { kind: 'stop', message: 'The payment was canceled. You can try again, or choose another payment method.' };
    case 'expired':
      return { kind: 'stop', message: 'The payment expired. You can try again.' };
    case 'failed':
      return { kind: 'stop', message: 'The payment failed. You can try again, or choose another payment method.' };
    default:
      return { kind: 'stop', message: "The payment wasn't completed. You can try again." };
  }
}

/** What checkout saves on the cart so the charge function finds the payment. */
export function toBilling(id: string) {
  return { mollie: { token: id }, intent: { mollie: { id } } };
}
