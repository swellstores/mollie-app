import { createPortal } from 'preact/compat';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { PaymentComponentProps, PaymentRedirectData, PaymentSubmitResult } from '@swell/apps-sdk/components';
import { onPay, onReturn, RETURN_PARAM, toBilling, type CartPayment } from './lib/checkout';

export const config = {
  description: "Send the shopper to Mollie's payment page and handle their return",
  extension: { id: 'mollie' },
  targets: [{ id: 'checkout.payment.methods' }],
  ui: true,
};

interface Leaving {
  url: string;
  cancel: () => void;
}

const OVERLAY = {
  position: 'fixed',
  inset: 0,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: '16px',
  background: 'rgba(0, 0, 0, 0.45)',
};

// The kit's tokens carry the checkout's own colors and corners.
const DIALOG = {
  boxSizing: 'border-box',
  display: 'grid',
  justifyItems: 'center', // A stretched link button only takes clicks in its middle.
  gap: '12px',
  width: '100%',
  maxWidth: '360px',
  padding: '24px',
  borderRadius: 'var(--swell-card-border-radius, var(--swell-border-radius, 12px))',
  background: 'var(--swell-color-background, Canvas)',
  color: 'var(--swell-color-foreground, CanvasText)',
  textAlign: 'center',
};

export default function MolliePayment({ context, on, payment }: PaymentComponentProps<never, { id: string }>) {
  const [leaving, setLeaving] = useState<Leaving | null>(null);
  // The handlers are registered once, and read the latest cart here.
  const latest = useRef(context);
  latest.current = context;

  // Not useEffect: it runs after checkout is told the component is ready, and checkout sends `redirect` right then.
  useLayoutEffect(() => {
    const cartId = () => latest.current.cart.id;

    const offSubmit = on('submit', async (): Promise<PaymentSubmitResult> => {
      const next = onPay(await payment.getIntent<CartPayment>({ cart_id: cartId() }));
      if (next.kind === 'order') return { billing: toBilling(next.id) };
      if (next.kind === 'stop') throw new Error(next.message);

      const url = next.url ?? (await payment.createIntent<{ checkout_url: string }>({ cart_id: cartId() })).checkout_url;
      // Browsers only let a frame send the page elsewhere from a click inside the frame, and Pay was clicked
      // outside it: ask for that click. It settles only on Cancel, as the page is on its way to Mollie otherwise.
      return new Promise((_, reject) => {
        setLeaving({
          url,
          cancel: () => {
            setLeaving(null);
            reject(new Error('The payment was canceled. You can try again, or choose another payment method.'));
          },
        });
      });
    });

    const offRedirect = on('redirect', async (data) => {
      const { params } = data as PaymentRedirectData;
      if (!(RETURN_PARAM in params)) return undefined; // Not a return from Mollie.
      const next = onReturn(await payment.getIntent<CartPayment>({ cart_id: cartId() }));
      if (next.kind === 'order') return { billing: toBilling(next.id) };
      throw new Error(next.kind === 'stop' ? next.message : "The payment wasn't completed. You can try again.");
    });

    return () => {
      offSubmit();
      offRedirect();
    };
  }, [on, payment]);

  return (
    <>
      <swell-text>You'll be sent to Mollie to complete your payment securely.</swell-text>
      {leaving &&
        // A full-screen child of the body: the frame covers the checkout while it's there.
        createPortal(
          <div style={OVERLAY} role="dialog" aria-modal="true" aria-label="Pay with Mollie">
            <div style={DIALOG}>
              <swell-text type="strong">Pay with Mollie</swell-text>
              <swell-text>Continue to Mollie's secure page to pay. You'll come back here when you're done.</swell-text>
              <swell-button size="large" href={leaving.url} target="_top">
                Continue to Mollie
              </swell-button>
              {/* Spread: the kit's types leave out native events */}
              <swell-button appearance="plain" type="button" {...{ onClick: leaving.cancel }}>
                Cancel
              </swell-button>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
