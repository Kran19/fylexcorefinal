"use client";
import React, { useState, useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import cmsService from '@/services/cms.service';
import { fetchProducts } from '@/lib/api';
import { getFileUrl } from '@/lib/utils';
import { mapCommunityGalleryItem, CommunityGalleryCardItem } from '@/lib/communityGallery';

export interface CommunityReviewModalProps {
  isOpen: boolean;
  onClose: () => void;
  productId?: number | string | null;
  productName?: string;
  defaultAuthorName?: string;
  defaultVariantLabel?: string;
  watchOptions?: Array<{ id: number | string; name: string }>;
  onSubmitted?: (item: CommunityGalleryCardItem) => void;
}

/**
 * Shared portal modal for submitting collector watch reviews & photos.
 * Reused across "The FYLEX World." gallery, watch detail pages, and "Your Collection".
 */
export default function CommunityReviewModal({
  isOpen,
  onClose,
  productId = null,
  productName,
  defaultAuthorName = '',
  defaultVariantLabel = '',
  watchOptions = [],
  onSubmitted,
}: CommunityReviewModalProps) {
  const isWatchScoped = productId !== null && productId !== undefined && productId !== '';

  const [reviewName, setReviewName] = useState(defaultAuthorName || '');
  const [reviewSubtitle, setReviewSubtitle] = useState(defaultVariantLabel || '');
  const [selectedWatchId, setSelectedWatchId] = useState<string>(isWatchScoped ? String(productId) : '');
  const [reviewRating, setReviewRating] = useState('5.0');
  const [reviewText, setReviewText] = useState('');
  const [reviewFile, setReviewFile] = useState<File | null>(null);
  const [reviewPreview, setReviewPreview] = useState<string>('');
  const [reviewSubmitting, setReviewSubmitting] = useState(false);
  const [reviewError, setReviewError] = useState('');
  const [loadedWatchOptions, setLoadedWatchOptions] = useState<Array<{ id: number | string; name: string }>>([]);
  const reviewFileInputRef = useRef<HTMLInputElement | null>(null);

  const effectiveWatchOptions = watchOptions.length > 0 ? watchOptions : loadedWatchOptions;

  // Load watch choices on-demand when opened without a locked productId
  useEffect(() => {
    if (!isOpen || isWatchScoped || effectiveWatchOptions.length > 0) return;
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
  }, [isOpen, isWatchScoped, effectiveWatchOptions.length]);

  // Sync context defaults whenever the modal opens for a specific watch / purchase
  useEffect(() => {
    if (!isOpen) return;
    setReviewError('');
    setSelectedWatchId(isWatchScoped ? String(productId) : '');
    if (defaultVariantLabel) {
      setReviewSubtitle(defaultVariantLabel);
    }
    if (defaultAuthorName) {
      setReviewName((prev) => prev || defaultAuthorName);
    }
  }, [isOpen, isWatchScoped, productId, defaultVariantLabel, defaultAuthorName]);

  // Dismiss on Escape
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !reviewSubmitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, reviewSubmitting, onClose]);

  useEffect(() => {
    return () => {
      if (reviewPreview && reviewPreview.startsWith('blob:')) {
        try { URL.revokeObjectURL(reviewPreview); } catch {}
      }
    };
  }, [reviewPreview]);

  const resetForm = useCallback(() => {
    setReviewName(defaultAuthorName || '');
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
  }, [defaultAuthorName, defaultVariantLabel, isWatchScoped, productId]);

  const handleClose = useCallback(() => {
    if (reviewSubmitting) return;
    setReviewError('');
    onClose();
  }, [reviewSubmitting, onClose]);

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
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

  const handleSubmit = async (e: React.FormEvent) => {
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
      resetForm();
      onClose();
      onSubmitted?.(mappedItem);
    } catch {
      setReviewError('Something went wrong while uploading your review. Please try again.');
    } finally {
      setReviewSubmitting(false);
    }
  };

  if (!isOpen || typeof document === 'undefined') return null;

  return createPortal(
    <>
      <style>{`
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
          font-family: 'Inter', sans-serif;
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
      `}</style>
      <div className="fylex-review-modal-backdrop" onClick={handleClose}>
        <div
          className="fylex-review-modal"
          data-lenis-prevent="true"
          role="dialog"
          aria-modal="true"
          aria-label={productName ? `Review ${productName}` : 'Share Your Wristshot & Review'}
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
              onClick={handleClose}
              style={{ background: 'rgba(255,255,255,0.08)', border: 'none', color: '#fff', width: 32, height: 32, borderRadius: '50%', cursor: 'pointer', fontSize: '0.95rem' }}
            >
              ✕
            </button>
          </div>

          <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div>
              <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 600, color: 'rgba(255,255,255,0.8)', marginBottom: 6, textTransform: 'uppercase', letterSpacing: '0.08em' }}>
                Watch Photo *
              </label>
              <input
                ref={reviewFileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/avif"
                onChange={handleFileSelect}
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
                onClick={handleClose}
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
      </div>
    </>,
    document.body
  );
}
