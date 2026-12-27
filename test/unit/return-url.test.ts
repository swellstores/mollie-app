import { describe, it, expect } from 'vitest';
import { returnUrl } from '../../functions/lib/return-url';

describe('returnUrl', () => {
  it.each([
    ['https://shop.example.com/checkout/abc', 'https://shop.example.com/checkout/abc/payment?mollie_return=1'],
    ['https://smpl.swell.store/checkout/test/abc', 'https://smpl.swell.store/checkout/test/abc/payment?mollie_return=1'],
    ['https://smpl.swell.store/checkout/test-qa/abc', 'https://smpl.swell.store/checkout/test-qa/abc/payment?mollie_return=1'],
    // A custom checkout keeps its own address
    ['https://shop.example.com/pay?cart=abc', 'https://shop.example.com/pay?cart=abc&mollie_return=1'],
  ])('%s', (checkoutUrl, expected) => {
    expect(returnUrl(checkoutUrl)).toBe(expected);
  });
});
