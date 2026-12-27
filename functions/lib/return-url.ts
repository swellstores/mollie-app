/**
 * Where Mollie sends the shopper back: the payment step of the cart's checkout, marked as a return from Mollie
 * (components/lib/checkout.ts reads the marker).
 */
export function returnUrl(checkoutUrl: string): string {
  const url = new URL(checkoutUrl);
  // Hosted checkout only (/checkout/<id> or /checkout/test/<id>): a custom checkout has its own addresses.
  if (/^\/checkout\/(test(-[^/]+)?\/)?[^/]+$/.test(url.pathname)) url.pathname += '/payment';
  url.searchParams.set('mollie_return', '1');
  return url.toString();
}
