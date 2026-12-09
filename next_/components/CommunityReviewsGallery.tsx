"use client";
import React, { useState, useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import cmsService from '@/services/cms.service';
import { fetchProducts } from '@/lib/api';
import { getFileUrl } from '@/lib/utils';
import { mapCommunityGalleryItem } from '@/lib/communityGallery';

function buildGalleryColumns(items: any[]) {
  const cols: any[][] = [];
  let idx = 0;
  let big = true;
  while (idx < items.length) {
    const size = big ? 3 : 2;
    const col = items.slice(idx, idx + size);
    if (col.length) cols.push(col);
    idx += size;
    big = !big;
  }
  return cols;
}

const GalleryCarousel = ({
  items,
  active,
  paused = false,
  onSelectCard,
}: {
  items: any[];
  active: boolean;
  paused?: boolean;
  onSelectCard?: (origIndex: number) => void;
}) => {
  const trackRef = useRef<HTMLDivElement>(null);
  const rafRef = useRef<number | null>(null);
  const posRef = useRef<number>(0);
  const velRef = useRef<number>(0);
  const isDragging = useRef<boolean>(false);
  const isHoveredRef = useRef<boolean>(false);
  const isExternalPausedRef = useRef<boolean>(paused);
  const dragStartX = useRef<number>(0);
  const dragStartY = useRef<number>(0);
  const dragStartPos = useRef<number>(0);
  const lastDragX = useRef<number>(0);
  const lastDragTime = useRef<number>(0);
  const movedDistanceRef = useRef<number>(0);
  const halfWidthRef = useRef<number>(0);
  const AUTO_SPEED = 0.6;

  useEffect(() => {
    isExternalPausedRef.current = paused;
    if (paused) {
      isHoveredRef.current = false;
      isDragging.current = false;
      velRef.current = 0;
    }
  }, [paused]);

  useEffect(() => {
    if (!active) return;
    const measure = () => {
      if (trackRef.current) {
        halfWidthRef.current = trackRef.current.scrollWidth / 2;
      }
    };
    requestAnimationFrame(() => requestAnimationFrame(measure));
    window.addEventListener('resize', measure, { passive: true });
    return () => window.removeEventListener('resize', measure);
  }, [active, items]);

  const tick = useCallback(() => {
    const half = halfWidthRef.current;
    const isPaused = isHoveredRef.current || isExternalPausedRef.current;

    if (!isDragging.current) {
      if (isPaused) {
        velRef.current = 0;
      } else {
        velRef.current *= 0.92;
        if (Math.abs(velRef.current) < 0.05) velRef.current = 0;
      }
    }

    if (!isPaused || isDragging.current) {
      posRef.current -= AUTO_SPEED + Math.max(0, velRef.current);
    }

    if (half > 0 && Math.abs(posRef.current) >= half) {
      posRef.current += half;
    }

    if (trackRef.current) {
      trackRef.current.style.transform = `translate3d(${posRef.current}px, 0, 0)`;
    }

    rafRef.current = requestAnimationFrame(tick);
  }, []);

  useEffect(() => {
    if (!active) return;
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
      }
    };
  }, [active, tick]);

  const onPointerDown = useCallback((e: any) => {
    isDragging.current = true;
    const clientX = 'clientX' in e ? e.clientX : e.touches?.[0]?.clientX ?? 0;
    const clientY = 'clientY' in e ? e.clientY : e.touches?.[0]?.clientY ?? 0;
    dragStartX.current = clientX;
    dragStartY.current = clientY;
    dragStartPos.current = posRef.current;
    lastDragX.current = clientX;
    lastDragTime.current = performance.now();
    movedDistanceRef.current = 0;
    velRef.current = 0;
  }, []);

  const onPointerMove = useCallback((e: any) => {
    if (!isDragging.current) return;
    const clientX = 'clientX' in e ? e.clientX : e.touches?.[0]?.clientX ?? 0;
    const clientY = 'clientY' in e ? e.clientY : e.touches?.[0]?.clientY ?? 0;
    const delta = clientX - dragStartX.current;
    const dist = Math.hypot(delta, clientY - dragStartY.current);
    if (dist > movedDistanceRef.current) {
      movedDistanceRef.current = dist;
    }
    if (dist > 6) {
      if (e.pointerId != null && e.pointerType === 'mouse' && !(trackRef.current as any)?.hasPointerCapture?.(e.pointerId)) {
        try {
          (trackRef.current as any)?.setPointerCapture?.(e.pointerId);
        } catch {}
      }
    }

    const clampedDelta = Math.min(0, delta);
    posRef.current = dragStartPos.current + clampedDelta;

    const now = performance.now();
    const dt = now - lastDragTime.current;
    if (dt > 0) {
      const rawVel = ((lastDragX.current - clientX) / dt) * (1000 / 60);
      velRef.current = Math.max(0, rawVel);
    }
    lastDragX.current = clientX;
    lastDragTime.current = now;
  }, []);

  const onPointerUp = useCallback((e?: any) => {
    isDragging.current = false;
    if (e?.pointerId != null) {
      try {
        if ((trackRef.current as any)?.hasPointerCapture?.(e.pointerId)) {
          (trackRef.current as any)?.releasePointerCapture?.(e.pointerId);
        }
      } catch {}
    }
  }, []);

  const indexedItems = items.map((item, idx) => ({ ...item, __origIndex: idx }));
  let safeItems = [...indexedItems];
  while (safeItems.length < 20) {
    safeItems = [...safeItems, ...indexedItems];
  }
  while (safeItems.length % 5 !== 0 && safeItems.length % 5 !== 3) {
    safeItems.push(indexedItems[safeItems.length % indexedItems.length]);
  }

  const cols = buildGalleryColumns(safeItems);
  const allCols = [...cols, ...cols];

  return (
    <div
      className="fylex-gallery-viewport"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerLeave={(e: any) => {
        onPointerUp(e);
        isHoveredRef.current = false;
      }}
      onTouchStart={(e: any) => {
        const t = e.touches?.[0];
        if (t) onPointerDown({ clientX: t.clientX, clientY: t.clientY, pointerType: 'touch' });
      }}
      onTouchMove={(e: any) => {
        const t = e.touches?.[0];
        if (t) onPointerMove({ clientX: t.clientX, clientY: t.clientY, pointerType: 'touch' });
      }}
      onTouchEnd={onPointerUp}
    >
      <div className="fylex-gallery-track" ref={trackRef}>
        {allCols.map((col, ci) => (
          <div className="fylex-gallery-col" key={ci}>
            {col.map((g, i) => {
              const formattedRating =
                typeof g.rating === 'number' && !Number.isNaN(g.rating) && g.rating > 0
                  ? Math.min(5, g.rating).toFixed(1)
                  : null;
              const hasTestimonial = Boolean(g.testimonial || g.authorName || g.authorSubtitle);

              return (
                <div
                  role="button"
                  tabIndex={0}
                  aria-label={g.authorName ? `Open review by ${g.authorName}` : 'Open timepiece photo'}
                  className={`fylex-gallery-item${hasTestimonial ? ' has-testimonial' : ''}`}
                  key={i}
                  onPointerEnter={(e: any) => {
                    if (e.pointerType === 'mouse' && hasTestimonial) {
                      isHoveredRef.current = true;
                    }
                  }}
                  onPointerLeave={(e: any) => {
                    if (e.pointerType === 'mouse') {
                      isHoveredRef.current = false;
                    }
                  }}
                  onClick={() => {
                    if (movedDistanceRef.current > 6) return;
                    onSelectCard?.(g.__origIndex ?? 0);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectCard?.(g.__origIndex ?? 0);
                    }
                  }}
                >
                  <img
                    src={g.src}
                    alt={g.alt || 'FYLEX Atelier'}
                    width={240}
                    height={260}
                    loading="lazy"
                    decoding="async"
                    draggable={false}
                    style={
                      g.rotation
                        ? {
                            transform: `rotate(${g.rotation}deg) ${g.rotation % 180 !== 0 ? 'scale(1.35)' : 'scale(1)'}`,
                            transition: 'transform 0.3s ease',
                          }
                        : undefined
                    }
                    onError={(e: any) => {
                      e.currentTarget.onerror = null;
                      e.currentTarget.src = '/Rim.webp';
                    }}
                  />
                  {formattedRating && (
                    <div className="fylex-rating-badge" aria-label={`Rated ${formattedRating} out of 5`}>
                      <svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor" aria-hidden="true">
                        <path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z" />
                      </svg>
                      <span>{formattedRating}</span>
                    </div>
                  )}
                  {hasTestimonial ? (
                    <div className="fylex-testimonial-overlay">
                      <div className="fylex-testimonial-card">
                        {g.testimonial && (
                          <p className="fylex-testimonial-quote">&ldquo;{g.testimonial}&rdquo;</p>
                        )}
                        {(g.authorName || g.authorSubtitle) && (
                          <div className="fylex-testimonial-meta">
                            {g.authorName && <span className="fylex-testimonial-author">{g.authorName}</span>}
                            {g.authorSubtitle && <span className="fylex-testimonial-sub">{g.authorSubtitle}</span>}
                          </div>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="fylex-overlay" />
                  )}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
};

export interface CommunityReviewsGalleryProps {
  initialItems?: any[];
  fallbackItems?: any[];
  productId?: number | string | null;
  productName?: string;
  defaultVariantLabel?: string;
  watchOptions?: Array<{ id: number | string; name: string }>;
  sectionId?: string;
  active?: boolean;
  onReviewsChange?: (items: any[]) => void;
}

/**
 * Shared "The FYLEX World." marquee testimonial gallery + customer "Add Review" flow.
 * Shows all reviews on Home or filters strictly to `productId` on individual watch pages.
 */
export default function CommunityReviewsGallery({
  initialItems,
  fallbackItems = [],
  productId = null,
  productName,
  defaultVariantLabel = '',
  watchOptions = [],
  sectionId = 'gallery',
  active = true,
  onReviewsChange,
}: CommunityReviewsGalleryProps) {
  const isWatchScoped = productId !== null && productId !== undefined && productId !== '';
  const [items, setItems] = useState<any[]>(Array.isArray(initialItems) ? initialItems : []);
  const [loading, setLoading] = useState<boolean>(Boolean(isWatchScoped));

  const [showReviewModal, setShowReviewModal] = useState(false);
  const [reviewName, setReviewName] = useState('');
  const [reviewSubtitle, setReviewSubtitle] = useState(defaultVariantLabel || '');
  const [selectedWatchId, setSelectedWatchId] = useState<string>(isWatchScoped ? String(productId) : '');
  const [reviewRating, setReviewRating] = useState('5.0');
  const [reviewText, setReviewText] = useState('');
  const [reviewFile, setReviewFile] = useState<File | null>(null);
  const [reviewPreview, setReviewPreview] = useState<string>('');
  const [reviewSubmitting, setReviewSubmitting] = useState(false);
  const [reviewError, setReviewError] = useState('');
  const [reviewSuccess, setReviewSuccess] = useState('');
  const [loadedWatchOptions, setLoadedWatchOptions] = useState<Array<{ id: number | string; name: string }>>([]);
  const [selectedReviewIndex, setSelectedReviewIndex] = useState<number | null>(null);
  const reviewFileInputRef = useRef<HTMLInputElement | null>(null);

  const effectiveWatchOptions = watchOptions.length > 0 ? watchOptions : loadedWatchOptions;

  useEffect(() => {
    if (!showReviewModal || isWatchScoped || effectiveWatchOptions.length > 0) return;
    let cancelled = false;
    fetchProducts()
      .then((res: any) => {
        if (cancelled) return;
        const list = res?.data || (Array.isArray(res) ? res : []);
        if (Array.isArray(list) && list.length > 0) {
          setLoadedWatchOptions(
            list
              .filter((p: any) => p?.id && p?.name)
              .map((p: any) => ({ id: p.id, name: p.name }))
          );
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [showReviewModal, isWatchScoped, effectiveWatchOptions.length]);

  useEffect(() => {
    if (Array.isArray(initialItems) && !isWatchScoped) {
      setItems(initialItems);
    }
  }, [initialItems, isWatchScoped]);

  useEffect(() => {
    setSelectedWatchId(isWatchScoped ? String(productId) : '');
  }, [isWatchScoped, productId]);

  // Fetch watch-scoped reviews (or refresh Home gallery to bypass SSR cache lag)
  useEffect(() => {
    let cancelled = false;
    if (isWatchScoped) setLoading(true);

    cmsService
      .getCommunityImages(isWatchScoped ? productId : null)
      .then((res: any) => {
        if (cancelled) return;
        if (res?.success && Array.isArray(res.data)) {
          const mapped = res.data
            .map((img: any) => mapCommunityGalleryItem(img, getFileUrl))
            .filter((img: any) => Boolean(img.src));
          setItems(mapped);
          onReviewsChange?.(mapped);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isWatchScoped, productId]);

  useEffect(() => {
    return () => {
      if (reviewPreview && reviewPreview.startsWith('blob:')) {
        try { URL.revokeObjectURL(reviewPreview); } catch {}
      }
    };
  }, [reviewPreview]);

  const resetReviewForm = useCallback(() => {
    setReviewName('');
    setReviewSubtitle(defaultVariantLabel || '');
    setSelectedWatchId(isWatchScoped ? String(productId) : '');
    setReviewRating('5.0');
    setReviewText('');
    setReviewFile(null);
    setReviewPreview((prev) => {
      if (prev && prev.startsWith('blob:')) {
        try { URL.revokeObjectURL(prev); } catch {}
      }
      return '';
    });
    setReviewError('');
    if (reviewFileInputRef.current) {
      reviewFileInputRef.current.value = '';
    }
  }, [defaultVariantLabel, isWatchScoped, productId]);

  const openModal = () => {
    setSelectedReviewIndex(null);
    setReviewError('');
    setReviewSuccess('');
    if (defaultVariantLabel && !reviewSubtitle) {
      setReviewSubtitle(defaultVariantLabel);
    }
    setShowReviewModal(true);
  };

  const closeSpotlight = useCallback(() => {
    setSelectedReviewIndex(null);
  }, []);

  const closeReviewModal = useCallback(() => {
    setShowReviewModal(false);
    setReviewError('');
  }, []);

  const handleReviewFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setReviewError('Please choose an image file (JPG, PNG, WebP, or AVIF).');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setReviewError('Photo size must be 10 MB or smaller.');
      return;
    }
    setReviewError('');
    setReviewFile(file);
    setReviewPreview((prev) => {
      if (prev && prev.startsWith('blob:')) {
        try { URL.revokeObjectURL(prev); } catch {}
      }
      return URL.createObjectURL(file);
    });
  };

  const handleReviewSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setReviewError('');

    if (!reviewFile) {
      setReviewError('Please upload a watch photo to share your review.');
      return;
    }
    const cleanName = reviewName.trim();
    const cleanText = reviewText.trim();
    if (cleanName.length < 2) {
      setReviewError('Please enter your name (at least 2 characters).');
      return;
    }
    if (cleanText.length < 5) {
      setReviewError('Please write a short testimonial (at least 5 characters).');
      return;
    }

    const numericRating = Number(reviewRating);
    const clampedRating =
      Number.isFinite(numericRating) && numericRating > 0
        ? Math.min(5, Math.max(0.5, Math.round(numericRating * 10) / 10))
        : 5;

    const effectiveProductId = isWatchScoped ? String(productId) : selectedWatchId;

    setReviewSubmitting(true);
    try {
      const fd = new FormData();
      fd.append('image', reviewFile);
      fd.append('authorName', cleanName);
      if (effectiveProductId) fd.append('productId', effectiveProductId);
      if (reviewSubtitle.trim()) fd.append('authorSubtitle', reviewSubtitle.trim());
      fd.append('rating', String(clampedRating));
      fd.append('testimonial', cleanText);

      const res: any = await cmsService.submitCommunityReview(fd);
      if (!res?.success || !res?.data) {
        setReviewError(res?.error || 'Could not submit your review. Please try again.');
        setReviewSubmitting(false);
        return;
      }

      const mappedItem = mapCommunityGalleryItem(res.data, getFileUrl);
      if (mappedItem.src) {
        setItems((prev) => {
          const next = [mappedItem, ...prev.filter((item) => item.id !== mappedItem.id)];
          onReviewsChange?.(next);
          return next;
        });
      }
      resetReviewForm();
      setShowReviewModal(false);
      setReviewSuccess(
        productName
          ? `Thank you! Your ${productName} review is now live.`
          : 'Thank you! Your review is now live in The FYLEX World.'
      );
    } catch {
      setReviewError('Something went wrong while uploading your review. Please try again.');
    } finally {
      setReviewSubmitting(false);
    }
  };

  const displayItems = items.length > 0 ? items : (!isWatchScoped ? fallbackItems : []);
  const selectedReview =
    selectedReviewIndex !== null && selectedReviewIndex >= 0 && selectedReviewIndex < displayItems.length
      ? displayItems[selectedReviewIndex]
      : null;

  useEffect(() => {
    if (selectedReviewIndex === null) return;
    if (selectedReviewIndex >= displayItems.length) {
      setSelectedReviewIndex(null);
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSelectedReviewIndex(null);
      } else if (e.key === 'ArrowRight' && displayItems.length > 1) {
        setSelectedReviewIndex((prev) => (prev === null ? 0 : (prev + 1) % displayItems.length));
      } else if (e.key === 'ArrowLeft' && displayItems.length > 1) {
        setSelectedReviewIndex((prev) => (prev === null ? 0 : (prev - 1 + displayItems.length) % displayItems.length));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedReviewIndex, displayItems.length]);

  return (
    <>
      <style>{`
        .fylex-gallery-section {
          position: relative;
          z-index: 10;
          padding: 80px 0 60px;
          background: #F9F9F7;
          border-top: 1px solid rgba(0,0,0,0.06);
          border-radius: var(--curve, 24px) var(--curve, 24px) 0 0;
          overflow: hidden;
          width: 100%;
          clear: both;
          margin-top: 0;
        }
        .fylex-gallery-section.watch-scoped {
          border-radius: 0;
          border-bottom: 1px solid rgba(0,0,0,0.06);
        }
        .fylex-gallery-header {
          text-align: center;
          margin-bottom: 52px;
          padding: 0 40px;
          position: relative;
          z-index: 2;
        }
        .fylex-gallery-header h2 {
          font-family: 'Avenir', 'Neue Haas Grotesk Display Pro', var(--font-inter), 'Inter', sans-serif;
          font-size: clamp(2rem, 5vw, 3rem);
          font-weight: 400; color: #111111;
          letter-spacing: 0.03em; margin: 0 0 12px;
        }
        .fylex-gallery-header p {
          color: #595959; font-size: 0.75rem;
          text-transform: uppercase; letter-spacing: 0.15em;
          margin: 0;
        }
        .fylex-gallery-viewport {
          width: 100%; overflow: hidden;
          cursor: grab; user-select: none;
          -webkit-user-select: none;
          touch-action: pan-y;
          padding: 20px 0 32px;
          position: relative;
          z-index: 2;
        }
        .fylex-gallery-viewport:active { cursor: grabbing; }
        .fylex-gallery-track {
          display: flex; gap: 16px;
          width: max-content;
          will-change: transform;
        }
        .fylex-gallery-col {
          display: flex; flex-direction: column;
          gap: 16px; width: 240px;
          flex-shrink: 0; align-self: center;
        }
        .fylex-gallery-item {
          position: relative; border-radius: 14px;
          overflow: hidden;
          border: 1px solid rgba(0,0,0,0.05);
          box-shadow: 0 8px 24px rgba(0,0,0,0.05);
          transition: transform 0.4s cubic-bezier(0.165,0.84,0.44,1),
                      box-shadow 0.4s cubic-bezier(0.165,0.84,0.44,1);
          background: #1a1a1a;
          height: 260px;
          width: 100%;
          cursor: pointer;
        }
        .fylex-gallery-section.has-spotlight .fylex-gallery-header,
        .fylex-gallery-section.has-spotlight .fylex-gallery-viewport {
          filter: blur(10px) brightness(0.78);
          transform: scale(0.988);
          transition: filter 0.3s ease, transform 0.35s cubic-bezier(0.165, 0.84, 0.44, 1);
          pointer-events: none;
        }
        @keyframes fylexSpotlightBackdropIn {
          from { opacity: 0; }
          to { opacity: 1; }
        }
        @keyframes fylexSpotlightCardIn {
          from { opacity: 0; transform: scale(0.88) translateY(14px); }
          to { opacity: 1; transform: scale(1) translateY(0); }
        }
        .fylex-spotlight-backdrop {
          position: fixed;
          inset: 0;
          z-index: 10001;
          background: rgba(8, 8, 10, 0.62);
          backdrop-filter: blur(18px) saturate(135%);
          -webkit-backdrop-filter: blur(18px) saturate(135%);
          display: flex;
          align-items: center;
          justify-content: center;
          padding: 20px;
          animation: fylexSpotlightBackdropIn 0.24s ease-out both;
        }
        .fylex-spotlight-card {
          position: relative;
          width: 100%;
          max-width: 780px;
          max-height: 90vh;
          background: #111113;
          color: #ffffff;
          border: 1px solid rgba(255, 255, 255, 0.14);
          border-radius: 22px;
          box-shadow: 0 36px 90px rgba(0, 0, 0, 0.68);
          overflow: hidden;
          display: grid;
          grid-template-columns: minmax(280px, 1.05fr) minmax(280px, 1fr);
          animation: fylexSpotlightCardIn 0.32s cubic-bezier(0.16, 1, 0.3, 1) both;
          overscroll-behavior: contain;
        }
        .fylex-spotlight-card.photo-only {
          max-width: 520px;
          grid-template-columns: 1fr;
        }
        .fylex-spotlight-media {
          position: relative;
          background: #18181b;
          min-height: 360px;
          max-height: 76vh;
          overflow: hidden;
        }
        .fylex-spotlight-media img {
          width: 100%;
          height: 100%;
          object-fit: cover;
          display: block;
        }
        .fylex-spotlight-body {
          padding: 28px 28px 24px;
          display: flex;
          flex-direction: column;
          justify-content: space-between;
          gap: 18px;
          overflow-y: auto;
          max-height: 76vh;
          -webkit-overflow-scrolling: touch;
        }
        .fylex-spotlight-close {
          position: absolute;
          top: 14px;
          right: 14px;
          z-index: 4;
          width: 36px;
          height: 36px;
          border-radius: 50%;
          border: 1px solid rgba(255, 255, 255, 0.18);
          background: rgba(12, 12, 14, 0.72);
          backdrop-filter: blur(8px);
          -webkit-backdrop-filter: blur(8px);
          color: #ffffff;
          display: flex;
          align-items: center;
          justify-content: center;
          cursor: pointer;
          font-size: 0.95rem;
          transition: transform 0.2s ease, background 0.2s ease;
        }
        .fylex-spotlight-close:hover {
          background: rgba(255, 255, 255, 0.18);
          transform: scale(1.06);
        }
        .fylex-spotlight-nav-btn {
          width: 34px;
          height: 34px;
          border-radius: 50%;
          border: 1px solid rgba(255, 255, 255, 0.16);
          background: rgba(255, 255, 255, 0.06);
          color: #ffffff;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          cursor: pointer;
          font-size: 0.9rem;
          transition: background 0.2s ease, border-color 0.2s ease;
        }
        .fylex-spotlight-nav-btn:hover {
          background: rgba(226, 192, 125, 0.18);
          border-color: rgba(226, 192, 125, 0.5);
        }
        @media (max-width: 768px) {
          .fylex-spotlight-backdrop { padding: 14px; }
          .fylex-spotlight-card {
            max-width: 440px;
            grid-template-columns: 1fr;
            max-height: 88vh;
            overflow-y: auto;
          }
          .fylex-spotlight-media {
            min-height: 260px;
            max-height: 44vh;
          }
          .fylex-spotlight-body {
            padding: 20px;
            max-height: none;
            overflow-y: visible;
          }
        }
        .fylex-gallery-item img {
          width: 100%; height: 100%; object-fit: cover;
          display: block;
          transition: transform 0.7s cubic-bezier(0.165,0.84,0.44,1);
          pointer-events: none; -webkit-user-drag: none;
        }
        .fylex-overlay {
          position: absolute; inset: 0;
          background: linear-gradient(to top, rgba(0,0,0,0.28), transparent);
          opacity: 0; transition: opacity 0.35s;
        }
        .fylex-rating-badge {
          position: absolute;
          top: 12px;
          left: 12px;
          z-index: 4;
          display: inline-flex;
          align-items: center;
          gap: 5px;
          padding: 5px 10px;
          border-radius: 999px;
          background: rgba(10, 10, 12, 0.72);
          backdrop-filter: blur(8px);
          -webkit-backdrop-filter: blur(8px);
          border: 1px solid rgba(255, 255, 255, 0.16);
          color: #ffffff;
          font-size: 0.75rem;
          font-weight: 600;
          letter-spacing: 0.02em;
          line-height: 1;
          pointer-events: none;
          box-shadow: 0 4px 12px rgba(0,0,0,0.22);
        }
        .fylex-rating-badge svg { color: #fbbf24; flex-shrink: 0; }
        .fylex-testimonial-overlay {
          position: absolute;
          inset: 0;
          z-index: 3;
          display: flex;
          flex-direction: column;
          justify-content: flex-end;
          padding: 48px 16px 16px;
          background: linear-gradient(180deg, rgba(8,8,10,0.22) 0%, rgba(8,8,10,0.74) 44%, rgba(6,6,8,0.95) 100%);
          backdrop-filter: blur(3px);
          -webkit-backdrop-filter: blur(3px);
          opacity: 0;
          transition: opacity 0.32s ease;
          pointer-events: none;
        }
        .fylex-testimonial-card {
          display: flex;
          flex-direction: column;
          gap: 10px;
          transform: translateY(8px);
          transition: transform 0.35s cubic-bezier(0.165,0.84,0.44,1);
        }
        .fylex-testimonial-quote {
          margin: 0;
          color: rgba(255, 255, 255, 0.95);
          font-size: 0.84rem;
          line-height: 1.48;
          font-weight: 400;
          display: -webkit-box;
          -webkit-line-clamp: 6;
          -webkit-box-orient: vertical;
          overflow: hidden;
        }
        .fylex-testimonial-meta {
          display: flex;
          flex-direction: column;
          gap: 2px;
          padding-top: 8px;
          border-top: 1px solid rgba(255, 255, 255, 0.14);
        }
        .fylex-testimonial-author { color: #ffffff; font-size: 0.78rem; font-weight: 600; letter-spacing: 0.02em; }
        .fylex-testimonial-sub { color: #e2c07d; font-size: 0.68rem; font-weight: 500; letter-spacing: 0.04em; }
        @media (hover: hover) {
          .fylex-gallery-item:hover {
            transform: translateY(-5px);
            box-shadow: 0 20px 44px rgba(0,0,0,0.10);
          }
          .fylex-gallery-item:hover img { transform: scale(1.06); }
          .fylex-gallery-item:hover .fylex-overlay { opacity: 1; }
          .fylex-gallery-item.has-testimonial:hover .fylex-testimonial-overlay { opacity: 1; }
          .fylex-gallery-item.has-testimonial:hover .fylex-testimonial-card { transform: translateY(0); }
        }
        .fylex-gallery-item.is-active {
          transform: translateY(-5px);
          box-shadow: 0 20px 44px rgba(0,0,0,0.14);
        }
        .fylex-gallery-item.is-active img { transform: scale(1.06); }
        .fylex-gallery-item.is-active .fylex-testimonial-overlay { opacity: 1; }
        .fylex-gallery-item.is-active .fylex-testimonial-card { transform: translateY(0); }

        .fylex-add-review-btn {
          margin-top: 14px;
          display: inline-flex;
          align-items: center;
          gap: 8px;
          padding: 10px 20px;
          border-radius: 999px;
          border: 1px solid rgba(17, 17, 17, 0.16);
          background: #111111;
          color: #ffffff;
          font-size: 0.78rem;
          font-weight: 600;
          letter-spacing: 0.12em;
          text-transform: uppercase;
          cursor: pointer;
          transition: transform 0.25s ease, box-shadow 0.25s ease, background 0.25s ease;
        }
        .fylex-add-review-btn svg { color: #fbbf24; }
        .fylex-add-review-btn:hover {
          transform: translateY(-2px);
          background: #222222;
          box-shadow: 0 10px 24px rgba(0, 0, 0, 0.14);
        }
        .fylex-review-success {
          margin: 12px auto 0;
          max-width: 440px;
          padding: 8px 14px;
          border-radius: 999px;
          background: rgba(16, 185, 129, 0.1);
          border: 1px solid rgba(16, 185, 129, 0.25);
          color: #065f46;
          font-size: 0.78rem;
          font-weight: 600;
          letter-spacing: 0.02em;
        }
        .fylex-watch-reviews-empty {
          max-width: 480px;
          margin: 0 auto 20px;
          padding: 28px 24px;
          border-radius: 16px;
          border: 1px dashed rgba(0,0,0,0.14);
          background: rgba(255,255,255,0.7);
          text-align: center;
          color: #555;
          font-size: 0.88rem;
          line-height: 1.5;
        }
        .fylex-review-modal-backdrop {
          position: fixed;
          inset: 0;
          z-index: 10000;
          background: rgba(0, 0, 0, 0.8);
          backdrop-filter: blur(10px);
          -webkit-backdrop-filter: blur(10px);
          display: flex;
          align-items: center;
          justify-content: center;
          padding: 18px;
        }
        .fylex-review-modal {
          width: 100%;
          max-width: 460px;
          max-height: 90vh;
          overflow-y: auto;
          background: #111113;
          color: #ffffff;
          border: 1px solid rgba(255, 255, 255, 0.12);
          border-radius: 18px;
          padding: 24px;
          box-shadow: 0 30px 70px rgba(0, 0, 0, 0.65);
          overscroll-behavior: contain;
          -webkit-overflow-scrolling: touch;
        }
        .fylex-review-input {
          width: 100%;
          background: rgba(255, 255, 255, 0.05);
          border: 1px solid rgba(255, 255, 255, 0.14);
          border-radius: 10px;
          padding: 10px 12px;
          color: #ffffff;
          font-size: 0.88rem;
          outline: none;
          transition: border-color 0.2s ease, background 0.2s ease;
        }
        .fylex-review-input option { background: #111113; color: #ffffff; }
        .fylex-review-input:focus {
          border-color: #e2c07d;
          background: rgba(255, 255, 255, 0.08);
        }
        @media (max-width: 768px) {
          .fylex-gallery-section { padding: 60px 0 40px; }
          .fylex-gallery-col { width: 160px; }
          .fylex-gallery-track { gap: 10px; }
          .fylex-rating-badge { top: 10px; left: 10px; padding: 4px 8px; font-size: 0.7rem; gap: 4px; }
          .fylex-testimonial-overlay { padding: 40px 10px 12px; }
          .fylex-testimonial-card { gap: 7px; }
          .fylex-testimonial-quote { font-size: 0.74rem; line-height: 1.4; -webkit-line-clamp: 6; }
          .fylex-testimonial-meta { padding-top: 6px; }
          .fylex-testimonial-author { font-size: 0.72rem; }
          .fylex-testimonial-sub { font-size: 0.62rem; }
        }
      `}</style>

      <section className={`fylex-gallery-section${isWatchScoped ? ' watch-scoped' : ''}${selectedReview ? ' has-spotlight' : ''}`} id={sectionId}>
        <div className="fylex-gallery-header">
          <h2>
            The{' '}
            <img
              src="/fylex_logo_name.webp"
              alt="FYLEX"
              width={913}
              height={110}
              loading="lazy"
              decoding="async"
              style={{
                height: '0.7em',
                width: 'auto',
                display: 'inline-block',
                verticalAlign: 'middle',
                transform: 'translateY(-0.1em)',
                filter: 'invert(1)',
              }}
            />{' '}
            World.
          </h2>
          <p>{productName ? `Worn by ${productName} Collectors` : 'Worn by Collectors Nationwide'}</p>
          <button type="button" className="fylex-add-review-btn" onClick={openModal}>
            <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true">
              <path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z" />
            </svg>
            <span>Add Review</span>
          </button>
          {reviewSuccess && <div className="fylex-review-success">{reviewSuccess}</div>}
        </div>

        {!active ? (
          <div style={{ height: 536, width: '100%' }} aria-hidden="true" />
        ) : displayItems.length > 0 ? (
          <GalleryCarousel
            items={displayItems}
            active={active}
            paused={Boolean(selectedReview) || showReviewModal}
            onSelectCard={(origIdx) => setSelectedReviewIndex(origIdx)}
          />
        ) : isWatchScoped && !loading ? (
          <div style={{ padding: '0 20px' }}>
            <div className="fylex-watch-reviews-empty">
              No reviews for <strong>{productName || 'this timepiece'}</strong> yet. Share your wristshot to be featured here.
            </div>
          </div>
        ) : (
          <div style={{ height: 220, width: '100%' }} aria-hidden="true" />
        )}
      </section>

      {selectedReview && typeof document !== 'undefined' && (() => {
        const spotRating =
          typeof selectedReview.rating === 'number' && !Number.isNaN(selectedReview.rating) && selectedReview.rating > 0
            ? Math.min(5, selectedReview.rating).toFixed(1)
            : null;
        const spotHasText = Boolean(selectedReview.testimonial || selectedReview.authorName || selectedReview.authorSubtitle);
        return createPortal(
          <div
            className="fylex-spotlight-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label={selectedReview.authorName ? `Review by ${selectedReview.authorName}` : 'Timepiece photo spotlight'}
            onClick={closeSpotlight}
            onWheel={(e) => e.stopPropagation()}
            onTouchMove={(e) => e.stopPropagation()}
          >
            <div
              className={`fylex-spotlight-card${!spotHasText ? ' photo-only' : ''}`}
              data-lenis-prevent="true"
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                aria-label="Close review spotlight"
                className="fylex-spotlight-close"
                onClick={closeSpotlight}
              >
                ✕
              </button>

              <div className="fylex-spotlight-media">
                <img
                  src={selectedReview.src}
                  alt={selectedReview.alt || 'FYLEX Timepiece'}
                  style={
                    selectedReview.rotation
                      ? {
                          transform: `rotate(${selectedReview.rotation}deg) ${selectedReview.rotation % 180 !== 0 ? 'scale(1.35)' : 'scale(1)'}`,
                        }
                      : undefined
                  }
                  onError={(e) => {
                    e.currentTarget.onerror = null;
                    e.currentTarget.src = '/Rim.webp';
                  }}
                />
                {spotRating && (
                  <div className="fylex-rating-badge" style={{ top: 16, left: 16, padding: '6px 12px', fontSize: '0.82rem' }}>
                    <svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor" aria-hidden="true">
                      <path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z" />
                    </svg>
                    <span>{spotRating}</span>
                  </div>
                )}
              </div>

              {spotHasText && (
                <div className="fylex-spotlight-body">
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 16, paddingRight: 36 }}>
                      <span style={{ fontSize: '0.7rem', textTransform: 'uppercase', letterSpacing: '0.16em', color: '#e2c07d', fontWeight: 600 }}>
                        {selectedReview.productName || productName || 'Verified Collector'}
                      </span>
                    </div>

                    {selectedReview.testimonial && (
                      <p style={{ margin: 0, fontSize: '1.08rem', lineHeight: 1.65, color: 'rgba(255, 255, 255, 0.95)', fontWeight: 400 }}>
                        &ldquo;{selectedReview.testimonial}&rdquo;
                      </p>
                    )}
                  </div>

                  <div style={{ paddingTop: 18, borderTop: '1px solid rgba(255, 255, 255, 0.12)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0 }}>
                      {selectedReview.authorName && (
                        <span style={{ fontSize: '0.96rem', fontWeight: 600, color: '#ffffff' }}>
                          {selectedReview.authorName}
                        </span>
                      )}
                      {selectedReview.authorSubtitle && (
                        <span style={{ fontSize: '0.78rem', fontWeight: 500, color: '#e2c07d', letterSpacing: '0.03em' }}>
                          {selectedReview.authorSubtitle}
                        </span>
                      )}
                    </div>

                    {displayItems.length > 1 && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                        <button
                          type="button"
                          aria-label="Previous review"
                          className="fylex-spotlight-nav-btn"
                          onClick={() =>
                            setSelectedReviewIndex((prev) =>
                              prev === null ? 0 : (prev - 1 + displayItems.length) % displayItems.length
                            )
                          }
                        >
                          ←
                        </button>
                        <button
                          type="button"
                          aria-label="Next review"
                          className="fylex-spotlight-nav-btn"
                          onClick={() =>
                            setSelectedReviewIndex((prev) =>
                              prev === null ? 0 : (prev + 1) % displayItems.length
                            )
                          }
                        >
                          →
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>,
          document.body
        );
      })()}

      {showReviewModal && typeof document !== 'undefined' && createPortal(
        <div className="fylex-review-modal-backdrop" onClick={closeReviewModal}>
          <div
            className="fylex-review-modal"
            data-lenis-prevent="true"
            onClick={(e) => e.stopPropagation()}
            onWheel={(e) => e.stopPropagation()}
            onTouchMove={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 18, paddingBottom: 14, borderBottom: '1px solid rgba(255,255,255,0.1)' }}>
              <div>
                <h3 style={{ margin: 0, fontSize: '1.15rem', fontWeight: 500, letterSpacing: '0.03em', color: '#ffffff' }}>
                  {productName ? `Review ${productName}` : 'Share Your Wristshot & Review'}
                </h3>
                <p style={{ margin: '4px 0 0', fontSize: '0.75rem', color: 'rgba(255,255,255,0.6)' }}>
                  {productName ? `Featured on ${productName} & The FYLEX World` : 'Featured in The FYLEX World gallery'}
                </p>
              </div>
              <button
                type="button"
                aria-label="Close review modal"
                onClick={closeReviewModal}
                style={{ background: 'rgba(255,255,255,0.08)', border: 'none', color: '#fff', width: 32, height: 32, borderRadius: '50%', cursor: 'pointer', fontSize: '0.95rem' }}
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleReviewSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div>
                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 600, color: 'rgba(255,255,255,0.8)', marginBottom: 6, textTransform: 'uppercase', letterSpacing: '0.08em' }}>
                  Watch Photo *
                </label>
                <input
                  ref={reviewFileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/avif"
                  onChange={handleReviewFileSelect}
                  style={{ display: 'none' }}
                />
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => reviewFileInputRef.current?.click()}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      reviewFileInputRef.current?.click();
                    }
                  }}
                  style={{
                    position: 'relative',
                    width: '100%',
                    height: 170,
                    borderRadius: 12,
                    border: '1.5px dashed rgba(255,255,255,0.22)',
                    background: 'rgba(255,255,255,0.03)',
                    overflow: 'hidden',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: 'pointer',
                  }}
                >
                  {reviewPreview ? (
                    <>
                      <img src={reviewPreview} alt="Review preview" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                      <span
                        style={{
                          position: 'absolute',
                          bottom: 10,
                          right: 10,
                          padding: '5px 11px',
                          borderRadius: 999,
                          background: 'rgba(0,0,0,0.75)',
                          color: '#fff',
                          fontSize: '0.72rem',
                          fontWeight: 600,
                          border: '1px solid rgba(255,255,255,0.18)',
                        }}
                      >
                        Change Photo
                      </span>
                    </>
                  ) : (
                    <div style={{ textAlign: 'center', padding: 16, color: 'rgba(255,255,255,0.65)' }}>
                      <div style={{ fontSize: '1.4rem', marginBottom: 6, color: '#e2c07d' }}>+</div>
                      <div style={{ fontSize: '0.82rem', fontWeight: 600, color: '#fff' }}>Upload Watch Photo</div>
                      <div style={{ fontSize: '0.7rem', marginTop: 4 }}>JPG, PNG, WebP or AVIF (Max 10 MB)</div>
                    </div>
                  )}
                </div>
              </div>

              {!isWatchScoped && effectiveWatchOptions.length > 0 && (
                <div>
                  <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 600, color: 'rgba(255,255,255,0.8)', marginBottom: 6, textTransform: 'uppercase', letterSpacing: '0.08em' }}>
                    Watch Model (Optional)
                  </label>
                  <select
                    value={selectedWatchId}
                    onChange={(e) => setSelectedWatchId(e.target.value)}
                    className="fylex-review-input"
                  >
                    <option value="">General / All Watches</option>
                    {effectiveWatchOptions.map((w) => (
                      <option key={w.id} value={String(w.id)}>
                        {w.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 600, color: 'rgba(255,255,255,0.8)', marginBottom: 6, textTransform: 'uppercase', letterSpacing: '0.08em' }}>
                  Star Rating *
                </label>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    {[1, 2, 3, 4, 5].map((starVal) => {
                      const activeStar = Number(reviewRating || 0) >= starVal - 0.3;
                      return (
                        <button
                          key={starVal}
                          type="button"
                          onClick={() => setReviewRating(starVal.toFixed(1))}
                          aria-label={`Rate ${starVal} stars`}
                          style={{
                            background: 'transparent',
                            border: 'none',
                            padding: 2,
                            cursor: 'pointer',
                            color: activeStar ? '#fbbf24' : 'rgba(255,255,255,0.22)',
                            transition: 'transform 0.15s ease, color 0.15s ease',
                          }}
                        >
                          <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor">
                            <path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z" />
                          </svg>
                        </button>
                      );
                    })}
                  </div>
                  <input
                    type="number"
                    min="0.5"
                    max="5"
                    step="0.1"
                    value={reviewRating}
                    onChange={(e) => setReviewRating(e.target.value)}
                    aria-label="Exact rating (e.g. 4.8)"
                    className="fylex-review-input"
                    style={{ width: 84, textAlign: 'center', padding: '7px 8px', fontWeight: 600 }}
                  />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div>
                  <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 600, color: 'rgba(255,255,255,0.8)', marginBottom: 6, textTransform: 'uppercase', letterSpacing: '0.08em' }}>
                    Your Name *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={80}
                    value={reviewName}
                    onChange={(e) => setReviewName(e.target.value)}
                    placeholder="e.g. Aarav Mehta"
                    className="fylex-review-input"
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 600, color: 'rgba(255,255,255,0.8)', marginBottom: 6, textTransform: 'uppercase', letterSpacing: '0.08em' }}>
                    {productName ? 'Variant / City' : 'Watch / City'}
                  </label>
                  <input
                    type="text"
                    maxLength={80}
                    value={reviewSubtitle}
                    onChange={(e) => setReviewSubtitle(e.target.value)}
                    placeholder={productName ? `e.g. ${productName} • Mumbai` : 'e.g. Genesis • Mumbai'}
                    className="fylex-review-input"
                  />
                </div>
              </div>

              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <label style={{ fontSize: '0.75rem', fontWeight: 600, color: 'rgba(255,255,255,0.8)', textTransform: 'uppercase', letterSpacing: '0.08em' }}>
                    Your Testimonial *
                  </label>
                  <span style={{ fontSize: '0.68rem', color: 'rgba(255,255,255,0.45)' }}>{reviewText.length}/400</span>
                </div>
                <textarea
                  required
                  rows={3}
                  maxLength={400}
                  value={reviewText}
                  onChange={(e) => setReviewText(e.target.value)}
                  placeholder="Share how your timepiece looks and feels..."
                  className="fylex-review-input"
                  style={{ resize: 'vertical' }}
                />
              </div>

              {reviewError && (
                <div style={{ padding: '9px 12px', borderRadius: 8, background: 'rgba(239,68,68,0.16)', border: '1px solid rgba(239,68,68,0.35)', color: '#fca5a5', fontSize: '0.78rem' }}>
                  {reviewError}
                </div>
              )}

              <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 4 }}>
                <button
                  type="button"
                  onClick={closeReviewModal}
                  style={{ padding: '10px 18px', borderRadius: 999, border: '1px solid rgba(255,255,255,0.16)', background: 'transparent', color: '#fff', fontSize: '0.8rem', fontWeight: 500, cursor: 'pointer' }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={reviewSubmitting}
                  style={{ padding: '10px 22px', borderRadius: 999, border: 'none', background: '#ffffff', color: '#111111', fontSize: '0.8rem', fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', cursor: reviewSubmitting ? 'wait' : 'pointer', opacity: reviewSubmitting ? 0.7 : 1 }}
                >
                  {reviewSubmitting ? 'Submitting...' : 'Submit Review'}
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}
    </>
  );
}
