import { sameAmount, toMollieAmount, type MollieAmount } from './lib/amounts';
import { capturePayment, getPayment, isPaymentId, type MolliePayment, type MolliePaymentStatus } from './lib/mollie';
import { mollieSettings } from './lib/settings';

export const config: SwellConfig = {
  extension: 'mollie',
  description: 'Confirm the Mollie payment when the order is placed, then capture it if it was only held',
  model: {
    events: ['after:payment.charge'],
    fields: ['success', 'error', 'transaction_id', 'captured'],
  },
};

interface ChargeInput {
  amount?: number;
  currency?: string;
  captured?: boolean;
  transaction_id?: string;
  intent?: { mollie?: { id?: string } };
  mollie?: { token?: string };
  cart_id?: string;
  order_id?: string;
}

const NOT_PAID: Partial<Record<MolliePaymentStatus, string>> = {
  open: "The shopper hasn't completed the payment on Mollie yet.",
  pending: 'Mollie is still processing the payment.',
  canceled: 'The payment was canceled on Mollie.',
  expired: 'The payment expired on Mollie before it was completed.',
  failed: 'The payment failed on Mollie.',
};

function notPaid(status: MolliePaymentStatus): string {
  return NOT_PAID[status] ?? `The Mollie payment can't be used (status: ${status}).`;
}

function formatAmount(amount: MollieAmount): string {
  return `${amount.currency} ${amount.value}`;
}

/** The Mollie payment id: saved on the cart by the checkout component, or from the first charge call. */
function paymentId(input: ChargeInput): string | undefined {
  return [input.intent?.mollie?.id, input.transaction_id, input.mollie?.token].find(isPaymentId);
}

/**
 * The payment id comes from the cart's billing, which the shopper's browser can write: a payment made for another cart
 * must not pay for this one. A payment the first call accepted (now the Swell payment's transaction id) was checked then.
 */
async function assertOwnPayment(swell: SwellAPI, input: ChargeInput, payment: MolliePayment): Promise<void> {
  if (input.transaction_id === payment.id) return;
  let cartId = input.cart_id;
  if (!cartId && input.order_id) {
    const order = (await swell.get(`/orders/${input.order_id}`)) as { cart_id?: string } | null;
    cartId = order?.cart_id;
  }
  if (!cartId || payment.metadata?.cart_id !== String(cartId)) {
    throw new Error('This Mollie payment belongs to another cart.');
  }
}

/**
 * Swell may call this twice per order (captured: false to confirm, then captured: true to capture) or
 * only once with captured: true, so every call checks the amount itself. Mollie payments are created
 * and paid on Mollie's page before the order exists: this never creates a payment, it only checks
 * and captures one.
 */
export default async function (req: SwellRequest) {
  const input = req.data as ChargeInput;

  try {
    const id = paymentId(input);
    if (!id) throw new Error('No Mollie payment found for this order.');
    if (typeof input.amount !== 'number' || !input.currency) throw new Error('Missing amount or currency.');

    const settings = await mollieSettings(req.swell);
    const payment = await getPayment(settings.apiKey, id);
    const requested = toMollieAmount(input.amount, input.currency);

    await assertOwnPayment(req.swell, input, payment);

    if (payment.status !== 'paid' && payment.status !== 'authorized') {
      throw new Error(notPaid(payment.status));
    }

    if (payment.status === 'paid' || input.captured === false) {
      // Paid straight away (e.g. iDEAL), already captured, or the confirm call:
      // the shopper must have paid (or the payment holds) exactly the order amount.
      if (!sameAmount(payment.amount, input.amount, input.currency)) {
        throw new Error(
          `The amount paid on Mollie (${formatAmount(payment.amount)}) doesn't match the order total (${formatAmount(
            requested,
          )}).`,
        );
      }
    } else {
      // Capture a held payment: never more than the hold, and only part of it if Swell asks for less.
      if (
        requested.currency !== payment.amount.currency.toUpperCase() ||
        Number(requested.value) > Number(payment.amount.value)
      ) {
        throw new Error(
          `Can't capture ${formatAmount(requested)}: Mollie only holds ${formatAmount(payment.amount)} for this payment.`,
        );
      }
      const partial = Number(requested.value) < Number(payment.amount.value) ? requested : undefined;
      const capture = await capturePayment(settings.apiKey, payment.id, partial);
      if (capture.status === 'failed') throw new Error('Mollie could not capture the payment.');
    }

    // Mollie already took the money of a paid payment, whether or not Swell asked for the capture.
    const captured = payment.status === 'paid' || input.captured !== false;
    return { success: true, transaction_id: payment.id, captured };
  } catch (error) {
    return { success: false, error: { message: error instanceof Error ? error.message : String(error) } };
  }
}
