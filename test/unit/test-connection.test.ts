import { describe, it, expect, vi } from 'vitest';
import { createMockRequest } from '../helpers/mock-request';
import handler, { config } from '../../functions/test-connection';

function run(apiKey: string) {
  const swell = {
    settings: vi.fn().mockResolvedValue({ mollie: { api_key: apiKey } }),
    get: vi.fn().mockResolvedValue({ count: 0 }),
    put: vi.fn().mockResolvedValue({}),
  };
  return handler(createMockRequest({ swell: swell as unknown as SwellAPI, appId: 'mollie' }));
}

describe('test-connection', () => {
  it('is a dashboard action', () => {
    expect(config.action).toBe(true);
  });

  it('says it is connected and which methods it can use', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ _embedded: { methods: [{ id: 'ideal', description: 'iDEAL' }] } }))),
    );
    await expect(run('test_dHar4XY7LxsDOtmnkVtjNVWXLSlXsM')).resolves.toEqual({
      message: 'Connected in test mode. Payments are simulated; no money is moved. Payment methods: iDEAL',
    });
  });

  it('fails with what to fix', async () => {
    await expect(run('')).rejects.toThrow('Not connected. Add your Mollie API key above to accept payments.');
  });
});
