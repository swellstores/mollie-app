import { mollieSettings } from './lib/settings';
import { PAYMENTS, type PaymentRecord } from './lib/records';
import { followUp } from './lib/recovery';

export const config: SwellConfig = {
  description:
    "Look up a Mollie payment at its next check time, and create the order when the shopper paid but didn't return to checkout",
  model: {
    events: ['mollie-payment.created', 'mollie-payment.updated'],
    conditions: { resolution: 'pending', date_next_check: { $ne: null } },
    // Set when the payment starts, moved by each check, no longer used once the payment has an outcome
    schedule: { formula: 'date_next_check' },
  },
  timeout: 10000,
};

/** An error (Mollie unreachable, key rejected) fails the run: Swell retries it, and check-payments picks up what's left. */
export default async function (req: SwellRequest) {
  const { swell } = req;
  const record = (await swell.get(`${PAYMENTS}/${req.data.id}`)) as PaymentRecord | null;
  if (record?.resolution !== 'pending') return;

  const settings = await mollieSettings(swell);
  await followUp(swell, settings.apiKey, record);
}
