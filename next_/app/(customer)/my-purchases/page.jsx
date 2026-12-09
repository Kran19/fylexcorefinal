"use client";
import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useOrder } from '@/context/OrderContext';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { downloadInvoice } from '@/services/order.service';
import { getFileUrl, buildConfiguredVariantUrl } from '@/lib/utils';
import CommunityReviewModal from '@/components/CommunityReviewModal';

export default function MyPurchases() {
  const { orders } = useOrder();
  const { user } = useAuth();
  const toast = useToast();
  const router = useRouter();
  const [reviewTarget, setReviewTarget] = useState(null);
  const [submittedKeys, setSubmittedKeys] = useState(() => new Set());
  const [reviewBanner, setReviewBanner] = useState('');

  // Helper to build redirect URL to configured/explore watch page
  const buildRedirectUrl = (item) => {
    const productId = item.productId || item.product?.id || item.product_id;
    if (!productId) return '/explore';

    const variant = item.productVariant || item.variant;
    const resolvedVariantId = variant?.id || item.variantId;
    if (resolvedVariantId) {
      const attrs = (variant?.variantAttributes || [])
        .map((va) => ({
          name: va.attributeValue?.attribute?.name,
          value: va.attributeValue?.label || va.attributeValue?.value,
        }))
        .filter((a) => a.name && a.value);

      return buildConfiguredVariantUrl(
        productId,
        {
          id: resolvedVariantId,
          variantId: resolvedVariantId,
          attributes: attrs,
        },
        '/configured'
      );
    }

    return `/explore?watch=${productId}`;
  };

  // Helper to build variant name from attributes
  const getVariantName = (item) => {
    const variant = item.productVariant || item.variant;
    if (variant?.variantAttributes && variant.variantAttributes.length > 0) {
      return variant.variantAttributes.map(va => va.attributeValue?.label).join(', ');
    }
    return item.subtitle || item.titleAccent || '';
  };

  // Only show watches in "Your Collection" when the order status or shipping status is DELIVERED / COMPLETED
  const deliveredOrders = (orders || []).filter(order => {
    const status = (order.status || '').toLowerCase();
    const shippingStatus = (order.shippingStatus || '').toLowerCase();
    return status === 'delivered' || shippingStatus === 'delivered' || status === 'completed';
  });

  // Flatten delivered orders into individual item cards, expanding for quantity
  const allPurchasedUnits = deliveredOrders.flatMap(order => 
    order.items.flatMap(item => 
      Array.from({ length: item.qty || 1 }, (_, i) => ({
        ...item,
        orderDate: order.date,
        orderId: order.orderId || order.id,
        orderNumber: order.orderNumber || order.id,
        trackingUrl: order.trackingUrl || order.shipments?.[0]?.trackingUrl || (order.shipments?.[0]?.trackingNumber ? `https://shiprocket.co/tracking/${order.shipments[0].trackingNumber}` : null),
        carrier: order.carrier || order.shipments?.[0]?.carrier || 'Shiprocket',
        trackingNumber: order.trackingNumber || order.shipments?.[0]?.trackingNumber || null,
        redirectUrl: buildRedirectUrl(item),
        variantDisplay: getVariantName(item)
      }))
    )
  );

  return (
    <div className="purchases-page">
      <style>{`
        .purchases-page {
          min-height: 100vh;
          padding: 160px 5% 80px;
          background: #000000;
          color: #ffffff;
          font-family: 'Inter', sans-serif;
        }
        .purchases-container {
          max-width: 1200px;
          margin: 0 auto;
        }
        .purchases-header {
          margin-bottom: 30px;
          text-align: center;
        }
        .purchases-header h1 {
          font-size: 2rem;
          font-weight: 700;
          color: #ffffff;
          margin-bottom: 10px;
          letter-spacing: -0.02em;
        }
        .purchases-header p {
          color: #aaaaaa;
          font-size: 1.1rem;
        }

        .purchases-grid {
          display: grid;
          grid-template-columns: repeat(3, 1fr);
          gap: 30px;
        }

        .purchase-card {
          background: rgba(255, 255, 255, 0.03);
          backdrop-filter: blur(16px);
          -webkit-backdrop-filter: blur(16px);
          border: 1px solid rgba(255, 255, 255, 0.08);
          border-radius: 16px;
          display: flex;
          flex-direction: column;
          position: relative;
          cursor: pointer;
          transition: transform 0.3s ease, border-color 0.3s ease, background 0.3s ease;
          overflow: hidden;
          text-decoration: none;
        }
        .purchase-card:hover {
          transform: translateY(-5px);
        }

        .purchase-img-wrap {
          width: 100%;
          height: 450px;
          display: flex;
          align-items: center;
          justify-content: center;
          padding: 40px;
          background: transparent;
        }
        .purchase-img-wrap img {
          max-width: 100%;
          max-height: 100%;
          object-fit: contain;
        }

        .purchase-info {
          padding: 0 40px 40px;
          display: flex;
          flex-direction: column;
          flex-grow: 1;
        }

        .purchase-meta {
          display: flex;
          flex-direction: column;
          align-items: flex-start;
          gap: 4px;
        }
        .purchase-order-id {
          font-size: 0.75rem;
          color: #aaaaaa;
          font-weight: 500;
        }
        .btn-support-container {
          margin-top: auto;
          display: flex;
          justify-content: center;
          padding-top: 15px;
        }
        .btn-support {
          background: #ffffff;
          color: #000000;
          border: none;
          border-radius: 999px;
          cursor: pointer;
          font-family: 'Inter', sans-serif;
          font-weight: 700;
          font-size: 9px;
          padding: 8px 16px;
          text-transform: uppercase;
          letter-spacing: 0.1em;
          transition: all 0.3s ease;
        }
        .btn-support:hover {
          background: #e0e0e0;
        }
        .btn-review-cta {
          background: rgba(251, 191, 36, 0.14);
          color: #fcd34d;
          border: 1px solid rgba(251, 191, 36, 0.45);
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 6px;
        }
        .btn-review-cta:hover {
          background: rgba(251, 191, 36, 0.24);
          border-color: rgba(251, 191, 36, 0.75);
        }
        .collection-review-banner {
          max-width: 560px;
          margin: 16px auto 0;
          padding: 10px 16px;
          border-radius: 999px;
          background: rgba(16, 185, 129, 0.14);
          border: 1px solid rgba(16, 185, 129, 0.35);
          color: #6ee7b7;
          font-size: 0.82rem;
          font-weight: 500;
          display: inline-flex;
          align-items: center;
          gap: 10px;
          flex-wrap: wrap;
          justify-content: center;
        }

        .purchase-date {
          font-size: 0.8rem;
          font-weight: 700;
          color: #aaaaaa;
          text-transform: uppercase;
          letter-spacing: 0.1em;
        }
        .purchase-name {
          font-size: 1.8rem;
          font-weight: 700;
          color: #ffffff;
          // margin: 0 0 8px;
          line-height: 1.2;
        }
        .v-accent {
          display: block;
          color: #aaaaaa;
          font-size: 1.1rem;
          font-weight: 400;
         
        }

        .purchases-empty {
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          min-height: 40vh;
          text-align: center;
          padding: 40px 0;
        }
        .purchases-empty svg {
          display: none;
        }
        .purchases-empty h2 {
          font-size: 1.2rem;
          margin-bottom: 20px;
          font-weight: 500;
          color: #ffffff;
        }
        .purchases-empty p {
          display: none;
        }
        .empty-cta {
          display: inline-block;
          padding: 10px 20px;
          background: #ffffff;
          color: #000000;
          text-decoration: none;
          font-size: 10px;
          font-weight: 700;
          transition: background 0.3s;
          text-transform: uppercase;
          border-radius: 999px;
          letter-spacing: 0.1em;
        }
        .empty-cta:hover {
          background: #e0e0e0;
        }
        
        .get-help-btn {
          display: inline-block;
          margin-top: 15px;
          padding: 10px 20px;
          background: transparent;
          color: #ffffff;
          border: 1px solid #ffffff;
          text-decoration: none;
          font-size: 10px;
          font-weight: 700;
          transition: background 0.3s, color 0.3s;
          text-transform: uppercase;
          border-radius: 999px;
          letter-spacing: 0.1em;
        }
        .get-help-btn:hover {
          background: #ffffff;
          color: #000000;
        }

        @media (max-width: 1024px) {
          .purchases-grid {
            grid-template-columns: repeat(2, 1fr);
          }
          .purchase-img-wrap {
            height: 350px;
          }
        }

        @media (max-width: 600px) {
          .purchases-grid {
            grid-template-columns: repeat(2, 1fr);
            gap: 15px;
          }
          .purchases-page {
            padding: 90px 3% 60px;
          }
          .purchase-info {
            padding: 0 15px 15px;
          }
          .purchase-img-wrap {
            height: 150px;
            padding: 20px;
          }
          .purchase-name {
            font-size: 1.1rem;
          }
          .v-accent {
            font-size: 0.9rem;
          }
          .purchase-date {
            font-size: 0.7rem;
          }
        }
      `}</style>

      <div className="purchases-container">
        <div className="purchases-header">
          <h1>Your Collection</h1>
          <p>Chronicles of your journey with Fylex.</p>
          {reviewBanner && (
            <div className="collection-review-banner">
              <span>{reviewBanner}</span>
              <Link href="/#gallery" style={{ color: '#ffffff', fontWeight: 700, textDecoration: 'underline', fontSize: '0.78rem' }}>
                View on Home →
              </Link>
            </div>
          )}
        </div>

        {allPurchasedUnits.length === 0 ? (
          <div className="purchases-empty">
            <h2>No purchases made yet.</h2>
            <Link href="/pre-configure" className="empty-cta">Browse Collection</Link>
          </div>
        ) : (
          <div className="purchases-grid">
            {allPurchasedUnits.map((unit, idx) => (
              <div 
                key={`${unit.orderId}-${unit.id}-${idx}`} 
                onClick={() => router.push(unit.redirectUrl)} 
                className="purchase-card"
              >
                <div className="purchase-img-wrap">
                  <img
                    src={getFileUrl(unit.image || unit.heroImage || unit.productVariant?.variantImages?.[0]?.media?.filePath || unit.productVariant?.variantImages?.[0]?.media?.fileName) || '/assets/fylex-watch-v2/premium.png'}
                    alt={unit.title}
                    onError={(e) => { e.currentTarget.onerror = null; e.currentTarget.src = '/assets/fylex-watch-v2/premium.png'; }}
                  />
                </div>
                <div className="purchase-info">
                  <div className="purchase-meta">
                    <span className="purchase-date">{unit.orderDate}</span>
                  </div>
                  <h3 className="purchase-name">
                    {unit.title}
                  </h3>
                  {unit.variantDisplay && <span className="v-accent">{unit.variantDisplay}</span>}

                  <div className="btn-support-container" style={{ display: 'flex', flexDirection: 'column', gap: '8px', paddingTop: '15px' }}>
                    <button
                      type="button"
                      className="btn-support btn-review-cta"
                      onClick={(e) => {
                        e.stopPropagation();
                        const unitKey = `${unit.orderId}-${unit.id}-${idx}`;
                        const pid =
                          unit.productId ||
                          unit.product?.id ||
                          unit.product_id ||
                          unit.productVariant?.productId ||
                          unit.variant?.productId ||
                          null;
                        setReviewTarget({
                          unitKey,
                          productId: pid,
                          productName: unit.title || '',
                          defaultVariantLabel: [unit.title, unit.variantDisplay].filter(Boolean).join(' • '),
                        });
                      }}
                    >
                      <svg viewBox="0 0 24 24" width="11" height="11" fill="currentColor" aria-hidden="true">
                        <path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z" />
                      </svg>
                      <span>{submittedKeys.has(`${unit.orderId}-${unit.id}-${idx}`) ? 'Reviewed ✓ (Add Another)' : 'Give Review'}</span>
                    </button>
                    <button 
                      className="btn-support" 
                      onClick={(e) => {
                        e.stopPropagation();
                        router.push('/profile');
                      }}
                    >
                      Track Order
                    </button>
                    {unit.trackingUrl && (
                      <a 
                        href={unit.trackingUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="btn-support" 
                        style={{ 
                          background: 'rgba(56, 189, 248, 0.12)', 
                          color: '#38bdf8', 
                          border: '1px solid rgba(56, 189, 248, 0.35)', 
                          textDecoration: 'none', 
                          textAlign: 'center',
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: '6px'
                        }}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <span>Live Shiprocket ↗</span>
                      </a>
                    )}
                    <button 
                      className="btn-support" 
                      style={{ background: 'transparent', color: '#fff', border: '1px solid #fff' }}
                      onClick={async (e) => {
                        e.stopPropagation();
                        const idToDownload = unit.orderId || unit.orderNumber || unit.id;
                        if (idToDownload) {
                          await downloadInvoice(idToDownload, true);
                        }
                      }}
                    >
                      Download Invoice
                    </button>
                    {unit.redirectUrl && unit.redirectUrl.includes('configure') && (
                      <button 
                        className="btn-support" 
                        style={{ background: 'transparent', color: '#fff', border: '1px solid #fff' }}
                        onClick={(e) => {
                          e.stopPropagation();
                          router.push(unit.redirectUrl);
                        }}
                      >
                        Configure
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <CommunityReviewModal
        isOpen={Boolean(reviewTarget)}
        onClose={() => setReviewTarget(null)}
        productId={reviewTarget?.productId}
        productName={reviewTarget?.productName}
        defaultAuthorName={user?.name || ''}
        defaultVariantLabel={reviewTarget?.defaultVariantLabel || ''}
        onSubmitted={() => {
          if (reviewTarget?.unitKey) {
            setSubmittedKeys((prev) => {
              const next = new Set(prev);
              next.add(reviewTarget.unitKey);
              return next;
            });
          }
          const label = reviewTarget?.productName || 'your watch';
          const msg = `Thank you! Your review for ${label} is now live in The FYLEX World.`;
          setReviewBanner(msg);
          toast?.success?.('Review submitted! Now live on Home screen.');
        }}
      />
    </div>
  );
}
