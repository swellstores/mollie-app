import { checkConnection } from './lib/connection';

export const config: SwellConfig = {
  description: 'Check the Mollie API key and list the payment methods it can use',
  action: true,
};

export default async function (req: SwellRequest) {
  const connection = await checkConnection(req.swell, req.appId);
  if (!connection.ok) throw new SwellError(connection.message, { status: 400 });
  return { message: `${connection.message} Payment methods: ${connection.methods}` };
}
