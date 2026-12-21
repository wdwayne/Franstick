import { Link } from 'react-router';
import type { CartItemDto } from '@sticker/shared';
import { formatJamaica, formatJmd, LIMITS } from '@sticker/shared';
import { Alert, Async, Badge, ErrorAlert, StickerImage } from '../components/ui';
import { useAuth } from '../lib/auth';
import { useCart } from '../lib/cart';
import { CART_ISSUE } from '../lib/status';

function Line({ item }: { item: CartItemDto }) {
  const { setQty, remove } = useCart();
  const max = Math.min(LIMITS.maxLineQuantity, item.availableQuantity ?? LIMITS.maxLineQuantity);
  return (
    <li className={`sticker flex gap-4 p-3 ${item.available ? '' : 'bg-red-50'}`}>
      <StickerImage src={item.imageUrl} alt={item.name} className="size-20 shrink-0 rounded-lg border-2 border-ink" />
      <div className="flex-1">
        <p className="font-bold">{item.name}</p>
        {item.type === 'QUOTE' && (
          <p className="text-xs text-neutral-600">Custom quote{item.checkoutExpiresAt && <> · buy by {formatJamaica(item.checkoutExpiresAt)}</>}</p>
        )}
        <p className="text-sm">{formatJmd(item.unitPriceJmd)} each</p>
        {item.issue && (
          <p className="mt-1">
            <Badge status="FAILED" label={CART_ISSUE[item.issue]} />
            {item.issue === 'INSUFFICIENT_STOCK' && (
              <span className="ml-2 text-xs">{item.availableQuantity ? `Only ${item.availableQuantity} left` : 'Sold out'}</span>
            )}
          </p>
        )}
        <div className="mt-2 flex items-center gap-3">
          {item.type === 'PRODUCT' && (
            <label className="text-sm">
              Qty{' '}
              <input
                type="number"
                min={1}
                max={max || 1}
                value={item.quantity}
                aria-label={`Quantity for ${item.name}`}
                className="input !w-20 !py-1"
                onChange={(e) => {
                  const v = Math.max(1, Math.min(max || 1, Number(e.target.value) || 1));
                  if (v !== item.quantity) setQty.mutate({ item, quantity: v });
                }}
              />
            </label>
          )}
          <button className="text-sm font-bold text-berry underline" onClick={() => remove.mutate(item)}>
            Remove
          </button>
        </div>
      </div>
      <p className="font-black">{formatJmd(item.lineTotalJmd)}</p>
    </li>
  );
}

export default function CartPage() {
  const { cart, loading, setQty, remove, isCustomer } = useCart();
  const { user, mergeNotice, clearMergeNotice } = useAuth();
  const empty = !cart || cart.items.length === 0;
  return (
    <div className="mx-auto max-w-3xl">
      <h1 className="mb-6 text-3xl font-black">Your cart</h1>
      {mergeNotice.length > 0 && (
        <div className="mb-4">
          <Alert kind="warn">
            <p className="font-bold">We adjusted some items from your earlier cart:</p>
            <ul className="list-disc pl-5">
              {mergeNotice.map((a) => (
                <li key={a.productId}>
                  {a.reason === 'UNAVAILABLE'
                    ? 'An item is no longer available and was removed.'
                    : `${a.name ?? 'An item'}: only ${a.applied} more could be added (limited stock).`}
                </li>
              ))}
            </ul>
            <button className="mt-2 text-xs font-bold underline" onClick={clearMergeNotice}>
              Dismiss
            </button>
          </Alert>
        </div>
      )}
      <ErrorAlert error={setQty.error ?? remove.error} />
      <Async q={{ isLoading: loading, error: null }}>
        {empty ? (
          <div className="sticker p-8 text-center">
            <p className="mb-4">Your cart is empty.</p>
            <Link to="/" className="btn-primary">
              Browse stickers
            </Link>
          </div>
        ) : (
          <>
            <ul className="space-y-3">
              {cart!.items.map((i) => (
                <Line key={i.id} item={i} />
              ))}
            </ul>
            <div className="sticker mt-6 p-4">
              <div className="flex justify-between text-lg font-black">
                <span>Subtotal</span>
                <span>{formatJmd(cart!.subtotalJmd)}</span>
              </div>
              <p className="mt-1 text-sm text-neutral-600">Delivery fee is added at checkout. Pay cash on delivery.</p>
              {cart!.hasIssues && (
                <div className="mt-3">
                  <Alert kind="warn">Some items can’t be bought right now. Remove or fix them to continue.</Alert>
                </div>
              )}
              <div className="mt-4 flex justify-end">
                {user && isCustomer ? (
                  <Link to="/checkout" aria-disabled={cart!.hasIssues} className={`btn-primary ${cart!.hasIssues ? 'pointer-events-none opacity-50' : ''}`}>
                    Checkout
                  </Link>
                ) : (
                  <Link to="/login?next=/checkout" className="btn-primary">
                    Sign in to checkout
                  </Link>
                )}
              </div>
            </div>
          </>
        )}
      </Async>
    </div>
  );
}
