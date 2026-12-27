import type { MollieAmount } from './amounts';
import type { MollieMode, MolliePayment } from './mollie';

/** App collection with one record per Mollie payment (models/mollie-payments.json). */
export const PAYMENTS = '/mollie-payments';

export type Resolution = 'pending' | 'completed' | 'recovered' | 'unmatched' | 'resolved' | 'abandoned';

export interface PaymentRecord {
  id: string;
  mollie_id: string;
  mode?: MollieMode;
  cart_id?: string;
  order_id?: string;
  amount?: number;
  currency?: string;
  mollie_status?: string;
  resolution: Resolution;
  date_created: string;
  date_paid?: string;
}

/** First check of a new payment: by then most shoppers have paid and come back, or left. */
export const FIRST_CHECK_MS = 15 * 60 * 1000;

export function formatAmount(amount: MollieAmount): string {
  return `${amount.currency} ${amount.value}`;
}

/** Remember a new Mollie payment so the safety net can follow it up. Never throws: checkout must not fail on this. */
export async function recordNewPayment(
  swell: SwellAPI,
  payment: MolliePayment,
  details: { cartId: string; amount: number; currency: string; mode: MollieMode },
): Promise<void> {
  try {
    await swell.post(PAYMENTS, {
      mollie_id: payment.id,
      source: 'checkout',
      mode: details.mode,
      cart_id: details.cartId,
      amount: details.amount,
      currency: details.currency,
      mollie_status: payment.status,
      resolution: 'pending',
      amount_display: formatAmount(payment.amount),
      mollie_url: payment.dashboardUrl ?? undefined,
      date_next_check: new Date(Date.now() + FIRST_CHECK_MS).toISOString(),
    });
  } catch {
    // Ignore: the payment itself works without the record; only the safety net loses track of it.
  }
}

/** Order number for display, or undefined when it can't be read. */
export async function orderNumber(swell: SwellAPI, orderId: string | undefined): Promise<string | undefined> {
  if (!orderId) return undefined;
  try {
    const order = (await swell.get(`/orders/${orderId}`, { fields: 'number' })) as { number?: string } | null;
    return order?.number ? `#${order.number}` : undefined;
  } catch {
    return undefined;
  }
}
