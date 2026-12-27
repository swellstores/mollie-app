import { keyMode, listMethods } from './mollie';
import { countUnmatched } from './recovery';
import { recordStatus, statusMessages } from './status';

export interface Connection {
  ok: boolean;
  apiKey: string;
  message: string;
  methods?: string;
}

/** Try the API key, and show the result on the Status panel. */
export async function checkConnection(swell: SwellAPI, appId: string): Promise<Connection> {
  const settings = (await swell.settings()) as { mollie?: { api_key?: string } };
  const apiKey = settings?.mollie?.api_key?.trim() ?? '';
  const mode = keyMode(apiKey);

  let connection: Connection;
  if (!apiKey) {
    connection = { ok: false, apiKey, message: statusMessages.notConnected };
  } else if (!mode) {
    connection = { ok: false, apiKey, message: statusMessages.invalidKey };
  } else {
    try {
      const methods = await listMethods(apiKey);
      connection = {
        ok: true,
        apiKey,
        message: statusMessages.connected(mode),
        methods: methods.length ? methods.map((method) => method.description).join(', ') : statusMessages.noMethods,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      connection = { ok: false, apiKey, message: statusMessages.connectionFailed(message) };
    }
  }

  let attention: string | undefined;
  if (connection.ok) {
    try {
      attention = statusMessages.attention(await countUnmatched(swell));
    } catch {
      attention = undefined; // The connection is still worth showing.
    }
  }
  await recordStatus(swell, appId, { message: connection.message, methods: connection.methods, attention });
  return connection;
}
