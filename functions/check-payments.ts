import { checkConnection } from './lib/connection';
import { recoverPayments } from './lib/recovery';

export const config: SwellConfig = {
  description: 'Every hour: check the Mollie connection, and follow up payments whose own check was missed',
  cron: {
    schedule: '25 * * * *',
    // Skipped until the API key is saved
    conditions: { $settings: { mollie: { api_key: { $empty: false } } } },
  },
  timeout: 10000,
};

export default async function (req: SwellRequest) {
  const { swell, appId } = req;
  const connection = await checkConnection(swell, appId);
  if (connection.ok) await recoverPayments(swell, connection.apiKey);
}
