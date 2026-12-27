import { describe, it, expect, vi } from 'vitest';
import { createMockRequest } from '../helpers/mock-request';
import handler, { config } from '../../functions/check-payment';

const RECORD = { id: 'rec_1', mollie_id: 'tr_1', resolution: 'pending', date_created: new Date().toISOString() };

function swellMock(record: object | null) {
  return {
    settings: vi.fn().mockResolvedValue({ mollie: { api_key: 'test_dHar4XY7LxsDOtmnkVtjNVWXLSlXsM' } }),
    get: vi.fn().mockResolvedValue(record),
    put: vi.fn().mockResolvedValue({}),
  };
}

const run = (swell: object) => handler(createMockRequest({ swell: swell as SwellAPI, data: { id: 'rec_1' } }));

describe('check-payment', () => {
  it('runs at the check time of a pending payment', () => {
    expect(config.model?.schedule).toEqual({ formula: 'date_next_check' });
    expect(config.model?.conditions).toEqual({ resolution: 'pending', date_next_check: { $ne: null } });
  });

  it('follows up the payment as it is now', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ id: 'tr_1', status: 'expired', amount: {} }), { status: 200 })),
    );
    const swell = swellMock(RECORD);
    await run(swell);
    expect(swell.get).toHaveBeenCalledWith('/mollie-payments/rec_1');
    expect(swell.put).toHaveBeenCalledWith('/mollie-payments/rec_1', expect.objectContaining({ resolution: 'abandoned' }));
  });

  it.each([null, { ...RECORD, resolution: 'resolved' }])('leaves a payment that has an outcome (%j)', async (record) => {
    const swell = swellMock(record);
    await run(swell);
    expect(swell.put).not.toHaveBeenCalled();
  });

  it('fails the run when Mollie is down, so Swell retries it', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"status":503,"detail":"Unavailable"}', { status: 503 })));
    await expect(run(swellMock(RECORD))).rejects.toThrow('Mollie API 503');
  });
});
