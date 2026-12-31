import { sameAmount, toMollieAmount } from './amounts';
import { getPayment, MollieApiError, type MolliePayment } from './mollie';
import { FIRST_CHECK_MS, formatAmount, orderNumber, PAYMENTS, type PaymentRecord } from './records';

/** Leave a paid payment alone this long, so the shopper's own checkout can place the order first. */
export const GRACE_MS = 10 * 60 * 1000;
/** Follow up payments started in this window. Bank transfers can stay pending for days. */
export const LOOKBACK_MS = 14 * 24 * 60 * 60 * 1000;
/** Longest wait between two checks of a payment that's still open or pending. */
export const MAX_CHECK_MS = 6 * 60 * 60 * 1000;
/** The hourly backup takes payments whose own check is this late. */
export const OVERDUE_MS = 30 * 60 * 1000;
/** Payments checked per backup run, and the time after which a run stops starting new checks (function limit is 10s). */
export const MAX_PER_RUN = 10;
export const TIME_BUDGET_MS = 6000;

export type Outcome = 'waiting' | 'abandoned' | 'completed' | 'recovered' | 'unmatched';

export interface RecoverySummary {
  checked: number;
  recovered: number;
  unmatched: number;
}

interface Cart {
  id?: string;
  order_id?: string;
  currency?: string;
  capture_total?: number;
  grand_total?: number;
}

function now(): Date {
  return new Date(Date.now());
}

function errorMessage(error: unknown): string {
  if (error && typeof error === 'object') {
    const body = (error as { body?: any }).body;
    const fromBody = body?.error?.message ?? body?.message;
    if (typeof fromBody === 'string') return fromBody;
    if (error instanceof Error) return error.message;
  }
  return String(error);
}

async function update(swell: SwellAPI, record: PaymentRecord, values: Record<string, unknown>): Promise<void> {
  await swell.put(`${PAYMENTS}/${record.id}`, values);
}

async function unmatched(
  swell: SwellAPI,
  record: PaymentRecord,
  payment: MolliePayment,
  reason: string,
  note: string,
  orderId?: string,
) {
  await update(swell, record, {
    resolution: 'unmatched',
    mollie_status: payment.status,
    reason,
    note,
    order_id: orderId,
    order_number: await orderNumber(swell, orderId),
  });
  return 'unmatched' as const;
}

/** Look again later: as long after now as the payment is old, so new payments are checked often and old ones rarely. */
function nextCheck(record: PaymentRecord): string {
  const age = now().getTime() - new Date(record.date_created).getTime();
  return new Date(now().getTime() + Math.min(Math.max(age, FIRST_CHECK_MS), MAX_CHECK_MS)).toISOString();
}

/** Decide what to do with one pending payment, and do it. */
export async function followUp(swell: SwellAPI, apiKey: string, record: PaymentRecord): Promise<Outcome> {
  let payment: MolliePayment;
  try {
    payment = await getPayment(apiKey, record.mollie_id);
  } catch (error) {
    // Unknown on Mollie (or not a Mollie id at all): stop following it up, so it can't block real payments.
    // Other errors (wrong key, Mollie down) are retried on the next run.
    if (error instanceof MollieApiError && [400, 404, 410].includes(error.status)) {
      await update(swell, record, {
        resolution: 'abandoned',
        reason: 'Not on Mollie',
        note: 'Not found on Mollie.',
        date_resolved: now().toISOString(),
      });
      return 'abandoned';
    }
    throw error;
  }

  if (payment.status === 'canceled' || payment.status === 'expired' || payment.status === 'failed') {
    await update(swell, record, {
      resolution: 'abandoned',
      mollie_status: payment.status,
      date_resolved: now().toISOString(),
    });
    return 'abandoned';
  }

  if (payment.status !== 'paid' && payment.status !== 'authorized') {
    await update(swell, record, { mollie_status: payment.status, date_next_check: nextCheck(record) });
    return 'waiting';
  }

  // Paid (or held). Did checkout already place the order?
  const cart = record.cart_id ? ((await swell.get(`/carts/${record.cart_id}`)) as Cart | null) : null;
  if (cart?.order_id) {
    // Full record: in testing, an unpaid order fetched with a `fields` filter wasn't seen as unpaid.
    const order = (await swell.get(`/orders/${cart.order_id}`)) as {
      number?: string;
      paid?: boolean;
      grand_total?: number;
      currency?: string;
      billing?: { method?: string; intent?: { mollie?: { id?: string } } };
    } | null;
    const { method, intent } = order?.billing ?? {};
    const paidOtherwise = method && method !== 'mollie';
    const paidByAnother = intent?.mollie?.id && intent.mollie.id !== payment.id;
    if (order?.paid === true && (paidOtherwise || paidByAnother)) {
      return unmatched(
        swell,
        record,
        payment,
        'Paid twice',
        `Order #${order.number} was paid with ${paidOtherwise ? 'another payment method' : 'another Mollie payment'}. Refund this one in Mollie.`,
        cart.order_id,
      );
    }
    // Only an explicit paid: true counts as paid.
    if (order && order.paid !== true) {
      // Checkout placed the order, but its payment was rejected (e.g. the cart grew after paying).
      const orderTotal =
        typeof order.grand_total === 'number' && order.currency
          ? formatAmount(toMollieAmount(order.grand_total, order.currency))
          : 'a different amount';
      return unmatched(
        swell,
        record,
        payment,
        'Order unpaid',
        `Order #${order.number} is unpaid: Mollie received ${formatAmount(payment.amount)}, the order is ${orderTotal}.`,
        cart.order_id,
      );
    }
    await update(swell, record, {
      resolution: 'completed',
      mollie_status: payment.status,
      order_id: cart.order_id,
      order_number: order?.number ? `#${order.number}` : undefined,
      date_resolved: now().toISOString(),
    });
    return 'completed';
  }

  const paidAt = payment.paidAt ?? record.date_paid ?? now().toISOString();
  const graceEnds = new Date(paidAt).getTime() + GRACE_MS;
  if (now().getTime() < graceEnds) {
    await update(swell, record, {
      mollie_status: payment.status,
      date_paid: new Date(paidAt).toISOString(), // Mollie sends +00:00, which Swell stores hours off
      date_next_check: new Date(graceEnds).toISOString(),
    });
    return 'waiting';
  }

  if (!cart?.id) {
    return unmatched(swell, record, payment, 'Cart gone', "The shopper's cart no longer exists.");
  }

  const total = cart.capture_total ?? cart.grand_total;
  if (typeof total !== 'number' || !cart.currency || !sameAmount(payment.amount, total, cart.currency)) {
    const cartTotal = typeof total === 'number' && cart.currency ? formatAmount(toMollieAmount(total, cart.currency)) : 'an unknown amount';
    return unmatched(
      swell,
      record,
      payment,
      'Cart changed',
      `Cart changed after payment: Mollie received ${formatAmount(payment.amount)}, the cart is now ${cartTotal}.`,
    );
  }

  let order: { id?: string; number?: string; paid?: boolean } | null;
  try {
    // Point the cart at the paid payment: the shopper may have started another one since.
    await swell.put(`/carts/${cart.id}`, {
      billing: { method: 'mollie', mollie: { token: payment.id }, intent: { mollie: { id: payment.id } } },
    });
    order = (await swell.post('/orders', { cart_id: cart.id })) as typeof order;
  } catch (error) {
    return unmatched(swell, record, payment, 'Order failed', `Couldn't create the order: ${errorMessage(error)}`);
  }
  if (!order?.id) {
    return unmatched(swell, record, payment, 'Order failed', "Couldn't create the order from the cart.");
  }
  if (order.paid === false) {
    return unmatched(
      swell,
      record,
      payment,
      'Payment not attached',
      `Order #${order.number} was created without the payment. Check it before shipping.`,
      order.id,
    );
  }

  await update(swell, record, {
    resolution: 'recovered',
    mollie_status: payment.status,
    order_id: order.id,
    order_number: order.number ? `#${order.number}` : undefined,
    reason: 'Shopper left',
    note: 'The shopper left after paying; the app created the order.',
    date_resolved: now().toISOString(),
  });
  return 'recovered';
}

/**
 * Backup for payments whose own check (functions/check-payment.ts) was lost or kept failing: follow them up, the most
 * overdue first, within the time budget. One failure doesn't stop the others.
 */
export async function recoverPayments(swell: SwellAPI, apiKey: string): Promise<RecoverySummary> {
  const started = Date.now();
  const since = new Date(Date.now() - LOOKBACK_MS).toISOString();
  const list = (await swell.get(PAYMENTS, {
    where: {
      resolution: 'pending',
      date_created: { $gte: since },
      // Records saved before this field existed have no check date.
      $or: [
        { date_next_check: { $lt: new Date(Date.now() - OVERDUE_MS).toISOString() } },
        { date_next_check: null },
      ],
    },
    sort: 'date_next_check asc',
    limit: MAX_PER_RUN,
  })) as { results?: PaymentRecord[] } | null;

  const summary: RecoverySummary = { checked: 0, recovered: 0, unmatched: 0 };
  for (const record of list?.results ?? []) {
    if (Date.now() - started > TIME_BUDGET_MS) break;
    summary.checked += 1;
    try {
      const outcome = await followUp(swell, apiKey, record);
      if (outcome === 'recovered') summary.recovered += 1;
      if (outcome === 'unmatched') summary.unmatched += 1;
    } catch {
      // Try this payment again on the next run.
    }
  }
  return summary;
}

/** How many payments are waiting for the merchant. */
export async function countUnmatched(swell: SwellAPI): Promise<number> {
  const result = (await swell.get(PAYMENTS, { where: { resolution: 'unmatched' }, limit: 1 })) as { count?: number } | null;
  return result?.count ?? 0;
}
