export interface CommunityGalleryCardItem {
  id?: number | string;
  productId: number | null;
  productName: string | null;
  src: string;
  alt: string;
  title?: string | null;
  rotation: number;
  rating: number | null;
  authorName: string | null;
  authorSubtitle: string | null;
  testimonial: string | null;
}

function normalizeOptionalString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** Parses an optional 0.1–5.0 star rating rounded to one decimal place. */
export function normalizeCommunityRating(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return null;
  const clamped = Math.min(5, Math.max(0.1, num));
  return Math.round(clamped * 10) / 10;
}

/** Normalizes a CMS community gallery record consistently across SSR and client fetches. */
export function mapCommunityGalleryItem(
  img: any,
  resolveSrc: (raw: any) => string | null
): CommunityGalleryCardItem {
  const src = resolveSrc(img?.image || img?.imageUrl || img?.image_url || img?.url) || '';
  const title = normalizeOptionalString(img?.title);
  const authorName = normalizeOptionalString(img?.authorName);
  const rawPid = img?.productId !== null && img?.productId !== undefined && img?.productId !== '' ? Number(img.productId) : null;
  const productId = rawPid && Number.isInteger(rawPid) && rawPid > 0 ? rawPid : null;
  const productName = normalizeOptionalString(img?.product?.name || img?.productName);
  return {
    id: img?.id,
    productId,
    productName,
    src,
    alt: title || authorName || 'The FYLEX World',
    title,
    rotation: Number(img?.rotation) || 0,
    rating: normalizeCommunityRating(img?.rating),
    authorName,
    authorSubtitle: normalizeOptionalString(img?.authorSubtitle),
    testimonial: normalizeOptionalString(img?.testimonial),
  };
}
