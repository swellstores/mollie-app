import { sameAmount } from './lib/amounts';
import { getPayment, isPaymentId, MollieApiError } from './lib/mollie';
import { mollieSettings } from './lib/settings';

export const config: SwellConfig = {
  extension: 'mollie',
  description: "Look up the cart's Mollie payment when the shopper pays or comes back from the payment page",
  model: {
    events: ['after:payment.get_intent'],
    fields: ['result', 'error'],
  },
};

interface Cart {
  id?: string;
  currency?: string;
  capture_total?: number;
  grand_total?: number;
  billing?: { intent?: { mollie?: { id?: string } } };
}

const NONE = { result: { status: 'none' } };

export default async function (req: SwellRequest) {
  const { swell } = req;
  const intent = (req.data.intent ?? {}) as { cart_id?: string };

  try {
    const cartId = typeof intent.cart_id === 'string' ? intent.cart_id : '';
    if (!cartId) throw new Error('Missing cart.');
    const cart = (await swell.get(`/carts/${cartId}`)) as Cart | null;
    if (!cart?.id) throw new Error('Cart not found.');

    const id = cart.billing?.intent?.mollie?.id;
    if (!isPaymentId(id)) return NONE;

    const settings = await mollieSettings(swell);
    let payment;
    try {
      payment = await getPayment(settings.apiKey, id);
    } catch (error) {
      // Not in this Mollie account, for example after the merchant changed the key: the shopper starts a new one.
      if (error instanceof MollieApiError && [404, 410].includes(error.status)) return NONE;
      throw error;
    }

    // Only what the browser needs: no metadata, no dashboard link.
    const total = cart.capture_total ?? cart.grand_total;
    return {
      result: {
        id: payment.id,
        status: payment.status,
        matches: typeof total === 'number' && !!cart.currency && sameAmount(payment.amount, total, cart.currency),
        checkout_url: payment.checkoutUrl ?? undefined,
      },
    };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}
