"use client";
import { clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs) {
  return twMerge(clsx(inputs));
}

export function getFileUrl(path) {
  if (!path) return null;
  if (typeof path === 'object') {
    path = extractMediaPath(path);
  }
  if (!path || typeof path !== 'string') return null;

  let cleanPath = path.trim();
  if (!cleanPath) return null;

  // Strip legacy /preload/ if present
  if (cleanPath.startsWith('/preload/')) {
    cleanPath = cleanPath.slice(8);
  }

  // Normalize internal host uploads (e.g. http://187.127.131.26/uploads/..., http://127.0.0.1:3001/uploads/..., http://localhost:5000/api/uploads/...)
  if (cleanPath.includes('/uploads/')) {
    const uploadIndex = cleanPath.indexOf('/uploads/');
    cleanPath = cleanPath.slice(uploadIndex + 1); // "uploads/..."
  } else if (cleanPath.includes('/api/uploads/')) {
    const apiUploadIndex = cleanPath.indexOf('/api/uploads/');
    cleanPath = cleanPath.slice(apiUploadIndex + 5); // "uploads/..."
  }

  // 1. Full absolute URLs (http, https, data)
  if (cleanPath.startsWith('http://') || cleanPath.startsWith('https://') || cleanPath.startsWith('data:')) {
    return cleanPath;
  }

  // 2. Relative frontend static assets (/assets/, /watch/, known public filenames)
  const isFrontendStatic = cleanPath.startsWith('/assets/') || cleanPath.startsWith('assets/') ||
    cleanPath.startsWith('/watch/') || cleanPath.startsWith('watch/') ||
    cleanPath.match(/^\/?(fylex_logo|fylex_logo_name|logo|fylex|Rim|Watch_1|dial1|rim1|footer_logo|auth-hero|login-models|registration-welcome|Origin)\.(png|webp|jpg|jpeg|svg)$/i);

  if (isFrontendStatic && !cleanPath.includes('uploads/')) {
    const assetPath = cleanPath.startsWith('/') ? cleanPath : `/${cleanPath}`;
    return assetPath;
  }

  // 3. Fallback for static watch PNG filenames (e.g. Olive-green-dial.png, white-gold.png)
  const basename = cleanPath.split('/').pop().split('\\').pop();
  if (basename.match(/^(36mm|40mm|Chocolate-dial|Diamond-paved|Diamondpavedial|Flutted|Olive-green-dial|brilliant-diamond-set|chocolate|everose-gold|goldwatch|left-side|metorite|metoritedial|olive-green|only-dial|premium|right-side|white-gold)\.png$/i)) {
    return `/assets/fylex-watch-v2/${basename}`;
  }

  // 4. Dynamic Backend API Uploads (NestJS server with /api prefix)
  let fileKey = cleanPath.replace(/^\/+/, '');
  if (fileKey.startsWith('api/uploads/')) {
    fileKey = fileKey.slice(12);
  } else if (fileKey.startsWith('uploads/')) {
    fileKey = fileKey.slice(8);
  }

  if (typeof window !== 'undefined') {
    const isLocalHost = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
    if (isLocalHost) {
      return `http://${window.location.hostname}:5000/api/uploads/${fileKey}`;
    }
  }

  return `/api/uploads/${fileKey}`;
}

function extractMediaPath(item) {
  if (!item) return null;
  if (typeof item === 'string') return item;
  const m = item.media || item;
  if (typeof m === 'string') return m;

  // PRIORITY: If compressed variant exists and serveMode is auto/accepted, return compressed path!
  if (m.serveMode !== 'original') {
    if (m.bestVariant?.filePath) return m.bestVariant.filePath;
    if (m.primaryVariant?.filePath) return m.primaryVariant.filePath;
    if (m.variants && Array.isArray(m.variants) && m.variants.length > 0) {
      const best = m.variants.reduce((prev, curr) => (Number(curr.fileSize) < Number(prev.fileSize) ? curr : prev), m.variants[0]);
      if (best?.filePath) return best.filePath;
    }
  }

  return m.url || m.filePath || m.path || m.fileName || null;
}

export function cleanConfigName(name, product = null) {
  if (!name || typeof name !== 'string') return '';

  let cleaned = name.trim();

  // If name has bullet separators " • " (e.g. "Fy • Gs • 664 • Gunblack • Black • Grey")
  if (cleaned.includes('•')) {
    const parts = cleaned.split(/\s*•\s*/).filter(Boolean);
    if (parts.length > 1) {
      const kept = [];
      let skippingPrefix = true;
      for (let i = 0; i < parts.length; i++) {
        const p = parts[i].trim();
        const isBrand = /^(fy|fylex)$/i.test(p);
        const isNumericCode = /^\d{2,5}$/.test(p);
        const isSkuKeyword = /^(sku|var|prod|order)[-_0-9]*/i.test(p);
        const isProductCode = product?.productCode && p.toLowerCase() === product.productCode.toLowerCase();
        const isModelAbbr = /^[A-Z]{1,3}$/i.test(p) && !/^(red|tan|blue|gold|rose|grey|gray|pink)$/i.test(p);

        const isSkuPart = isBrand || isNumericCode || isSkuKeyword || isProductCode || (isModelAbbr && (i === 0 || i === 1));

        if (skippingPrefix && isSkuPart) {
          continue;
        }
        skippingPrefix = false;
        kept.push(p);
      }
      if (kept.length > 0) {
        return kept.join(' • ');
      }
    }
  }

  // If name is raw hyphenated SKU (e.g. "FY-GS-664-GUNBLACK-BLACK-GREY")
  if (cleaned.includes('-')) {
    const parts = cleaned.split('-').filter(Boolean);
    if (parts.length > 1) {
      const kept = [];
      let skippingPrefix = true;
      for (let i = 0; i < parts.length; i++) {
        const p = parts[i].trim();
        const isBrand = /^(fy|fylex)$/i.test(p);
        const isNumericCode = /^\d{2,5}$/.test(p);
        const isSkuKeyword = /^(sku|var|prod|order)[-_0-9]*/i.test(p);
        const isProductCode = product?.productCode && p.toLowerCase() === product.productCode.toLowerCase();
        const isModelAbbr = /^[A-Z]{1,3}$/i.test(p) && !/^(red|tan|blue|gold|rose|grey|gray|pink)$/i.test(p);

        const isSkuPart = isBrand || isNumericCode || isSkuKeyword || isProductCode || (isModelAbbr && (i === 0 || i === 1));

        if (skippingPrefix && isSkuPart) {
          continue;
        }
        skippingPrefix = false;
        kept.push(p.split('_').map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(' '));
      }
      if (kept.length > 0) {
        return kept.join(' • ');
      }
    }
  }

  return cleaned;
}

/**
 * UNIFIED DISPLAY MODEL
 * One source of truth for price, image, and configuration across the entire app.
 * Use this in Homepage, Discover, Wishlist, Shop, and Admin.
 */
function formatSubtitle(targetVariant, product, fallbackVariant) {
    const v = targetVariant || fallbackVariant;
    
    // 1. Try variantAttributes labels
    if (v?.variantAttributes && Array.isArray(v.variantAttributes) && v.variantAttributes.length > 0) {
        const labels = v.variantAttributes
            .map(va => va.attributeValue?.label || va.attributeValue?.value || va.value)
            .filter(Boolean);
        if (labels.length > 0) {
            return cleanConfigName(labels.join(' • '), product);
        }
    }

    // 2. Try variant name (e.g., "Black blue, Black, Black")
    if (v?.name && v.name.trim() && !v.name.toUpperCase().startsWith('MERIDIAN-')) {
        const formattedName = v.name.split(',').map(s => s.trim()).join(' • ');
        return cleanConfigName(formattedName, product);
    }

    // 3. Transform raw SKU string like "MERIDIAN-BLACK-BLUE-BLACK-BLACK" or "FY-GS-664-GUNBLACK-BLACK-GREY" into meaningful information
    const rawSku = v?.sku || product?.sku;
    if (rawSku && typeof rawSku === 'string') {
        const cleaned = cleanConfigName(rawSku, product);
        if (cleaned && cleaned !== rawSku) {
            return cleaned;
        }
        const parts = rawSku.split('-').filter(Boolean);
        if (parts.length > 1) {
            const formattedParts = parts.map(p => {
                return p.split('_').map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(' ');
            });
            return cleanConfigName(formattedParts.join(' • '), product);
        }
    }

    return product?.subtitle || product?.tagline || 'Exquisite Handcrafted Timepiece';
}

export function getDisplayData(product, variant = null) {
    if (!product) return { name: '', price: 0, image: '', isConfigurable: false };

    let parsedTheme = {};
    if (product.theme) {
        if (typeof product.theme === 'object') {
            parsedTheme = product.theme;
        } else if (typeof product.theme === 'string') {
            try {
                parsedTheme = JSON.parse(product.theme);
            } catch (e) {}
        }
    }

    const isConfig = product.productType === 'configurable' || product.isConfigurable;
    
    // DETERMINISTIC SELECTION: Use variant only if explicitly provided.
    // Fallback to first variant ONLY for price/meta if product-level defaults are missing.
    const targetVariant = variant;
    const fallbackVariant = isConfig ? product.variants?.[0] : null;

    const priceValue = isConfig 
        ? (targetVariant?.sellingPrice || targetVariant?.price || fallbackVariant?.sellingPrice || fallbackVariant?.price || product.sellingPrice || product.price)
        : (product.sellingPrice || product.price);

    const comparePriceVal = targetVariant?.comparePrice 
        ? Number(targetVariant.comparePrice) 
        : (fallbackVariant?.comparePrice 
            ? Number(fallbackVariant.comparePrice) 
            : (parsedTheme.comparePrice ? Number(parsedTheme.comparePrice) : (product.comparePrice ? Number(product.comparePrice) : 0)));

    const effectivePrice = Number(priceValue || 0);
    const effectiveComparePrice = Number(comparePriceVal || 0);

    // If discountEnabled is explicitly specified in theme (from Admin switch), respect it.
    // Otherwise, if comparePrice > priceValue, default to enabled.
    const isDiscountToggleOn = parsedTheme.discountEnabled !== undefined 
        ? Boolean(parsedTheme.discountEnabled) 
        : Boolean(effectiveComparePrice > effectivePrice);

    const isDiscounted = Boolean(isDiscountToggleOn && effectiveComparePrice > effectivePrice && effectivePrice > 0);
    const discountPercent = isDiscounted ? Math.round(((effectiveComparePrice - effectivePrice) / effectiveComparePrice) * 100) : 0;
    const discountSavings = isDiscounted ? (effectiveComparePrice - effectivePrice) : 0;

    return {
        id: product.id?.toString(),
        variantId: targetVariant?.id?.toString(),
        name: product.name || product.title,
        subtitle: formatSubtitle(targetVariant, product, fallbackVariant),
        isConfigurable: isConfig,
        variant: targetVariant || fallbackVariant,
        price: effectivePrice,
        formattedPrice: `₹${effectivePrice.toLocaleString('en-IN')}`,
        comparePrice: effectiveComparePrice,
        formattedComparePrice: effectiveComparePrice > 0 ? `₹${effectiveComparePrice.toLocaleString('en-IN')}` : null,
        isDiscounted,
        discountPercent,
        discountSavings,
        discountBadge: isDiscounted && discountPercent > 0 ? `${discountPercent}% OFF` : null,
        discountEnabled: isDiscountToggleOn,
        image: resolveProductImage(product, targetVariant),
        heroBgImage: resolveProductBackground(product, targetVariant),
        slug: product.slug,
        sku: targetVariant?.sku || fallbackVariant?.sku || product.sku
    };
}

export function resolveProductImage(product, variant = null) {
  if (!product) return '/assets/fylex-watch-v2/premium.png';

  let resolvedPath = null;
  
  // 1. PRIORITY: Explicitly selected variant MAIN / Primary image
  if (variant) {
    const vImages = variant.variantImages || [];
    if (vImages.length > 0) {
      const mainImg = vImages.find(img => img.type === 'MAIN' || img.isPrimary || img.type === 'PRIMARY') || vImages[0];
      resolvedPath = extractMediaPath(mainImg);
    }
  }

  // 1.5. PRIORITY: Starred / Primary Variant image (If variant is not explicitly passed)
  if (!resolvedPath && product.variants?.length > 0) {
    const primaryV = product.variants.find(v => v.isDefault || v.isPrimary);
    if (primaryV) {
      const vImages = primaryV.variantImages || [];
      if (vImages.length > 0) {
        const mainImg = vImages.find(img => img.type === 'MAIN' || img.isPrimary || img.type === 'PRIMARY') || vImages[0];
        resolvedPath = extractMediaPath(mainImg);
      }
    }
  }

  // 2. PRIORITY: Product-level Default MAIN Media (Source of Truth)
  if (!resolvedPath && product.productMedia?.length > 0) {
    const mainMedia = product.productMedia.find(m => m.type === 'MAIN' || m.isPrimary || m.type === 'PRIMARY') || product.productMedia[0];
    resolvedPath = extractMediaPath(mainMedia);
  }

  // 3. PRIORITY: First variant MAIN media (If productMedia is empty)
  if (!resolvedPath && product.variants?.length > 0) {
    for (const firstV of product.variants) {
      const vImages = firstV.variantImages || [];
      if (vImages.length > 0) {
        const mainImg = vImages.find(img => img.type === 'MAIN' || img.isPrimary || img.type === 'PRIMARY') || vImages[0];
        resolvedPath = extractMediaPath(mainImg);
        if (resolvedPath) break;
      }
    }
  }

  // 4. LEGACY FALLBACK: images array
  if (!resolvedPath && product.images?.length > 0) {
    const imgs = Array.isArray(product.images) ? product.images : (typeof product.images === 'string' ? JSON.parse(product.images) : []);
    if (imgs.length > 0) resolvedPath = extractMediaPath(imgs[0]);
  }

  // 5. LEGACY FALLBACK: heroImage field
  if (!resolvedPath && product.heroImage) {
    resolvedPath = extractMediaPath(product.heroImage);
  }

  return resolvedPath ? getFileUrl(resolvedPath) : '/assets/fylex-watch-v2/premium.png';
}

export function resolveProductBackground(product, variant = null) {
  if (!product) return null;

  let resolvedPath = null;

  // 1. PRIORITY: Variant Background
  if (variant) {
    const vImages = variant.variantImages || [];
    const bgImg = vImages.find(img => img.type === 'HERO_BG');
    if (bgImg) resolvedPath = extractMediaPath(bgImg);
  }

  // 2. PRIORITY: Product Background
  if (!resolvedPath && product.productMedia?.length > 0) {
    const bgMedia = product.productMedia.find(m => m.type === 'HERO_BG');
    if (bgMedia) resolvedPath = extractMediaPath(bgMedia);
  }

  // 3. PRIORITY: Product-level Hero Background
  if (!resolvedPath && product.discoverHeroBgImage) {
    resolvedPath = extractMediaPath(product.discoverHeroBgImage);
  }

  return resolvedPath ? getFileUrl(resolvedPath) : null;
}

export function serializeConfig(params) {
  const searchParams = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value && key !== 'watch' && key !== 'mode') {
      searchParams.append(key, value);
    }
  });
  return searchParams.toString();
}

export function extractVariantAttributesList(variant) {
  return (variant?.variantAttributes || [])
    .map((va) => ({
      name: (va.attributeValue?.attribute?.name || '').toLowerCase().trim(),
      value: (va.attributeValue?.label || va.attributeValue?.value || '').trim(),
    }))
    .filter((a) => a.name && a.value);
}

export function buildConfiguredVariantUrl(productId, combo, basePath = '/configured') {
  const params = new URLSearchParams();
  if (productId) params.set('watch', String(productId));

  const rawVar = (combo?.variantId !== undefined && combo?.variantId !== null && combo?.variantId !== '')
    ? String(combo.variantId)
    : ((combo?.id !== undefined && combo?.id !== null && combo?.id !== '') ? String(combo.id) : '');

  if (!rawVar || rawVar.startsWith('order-')) {
    return `/explore?${params.toString()}`;
  }

  params.set('variant', rawVar);
  (combo?.attributes || []).forEach(({ name, value }) => {
    if (!name || !value) return;
    const clean = String(name).toLowerCase().trim();
    let normKey = clean;
    if (clean.includes('dial')) normKey = 'dial';
    else if (clean.includes('belt') || clean.includes('strap')) normKey = 'belt';
    else if (clean.includes('case') || clean.includes('bracelet') || clean.includes('model') || clean.includes('color')) normKey = 'case';
    params.set(normKey, value);
    if (clean !== normKey) params.set(clean, value);
  });

  return `${basePath}?${params.toString()}`;
}

export function buildSoldModalCombinations(prod, isVariantInStockFn) {
  if (!prod) return [];

  const checkInStock = typeof isVariantInStockFn === 'function'
    ? isVariantInStockFn
    : (v) => {
        if (!v) return false;
        if (v.isActive === false || v.isAvailable === false) return false;
        if (v.status === 'OUT_OF_STOCK' || v.status === 'INACTIVE') return false;
        const qty = Number(v.qty !== undefined ? v.qty : (v.stock !== undefined ? v.stock : 1));
        const reserved = Number(v.reservedQuantity || 0);
        return (qty - reserved) > 0;
      };

  const realOrderCards = [];
  let globalIdx = 1;
  (prod.orderItems || []).forEach((item) => {
    const variant = item.productVariant;
    const resolvedVarId = variant?.id?.toString() || item.productVariantId?.toString() || '';
    const qty = Math.max(1, Number(item.quantity || 1));
    for (let i = 0; i < qty; i++) {
      const vDisplay = getDisplayData(prod, variant);
      realOrderCards.push({
        id: `order-${item.id || globalIdx++}-${i}`,
        variantId: resolvedVarId,
        name: cleanConfigName(vDisplay.subtitle || vDisplay.name || prod.name, prod),
        img: vDisplay.image || prod.heroImage || prod.image,
        soldAt: item.createdAt
          ? new Date(item.createdAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
          : 'Recently',
        isRealOrder: true,
        sku: item.sku,
        attributes: extractVariantAttributesList(variant),
      });
    }
  });

  const rawVariants = prod.variants || [];
  const adminSoldConfigs = rawVariants
    .filter((v) =>
      Boolean(
        v.isSoldConfiguration === true ||
        v.isSoldConfiguration === 1 ||
        v.isSoldConfiguration === 'true' ||
        prod.isSoldConfiguration === true
      )
    )
    .map((v) => {
      const vDisplay = getDisplayData(prod, v);
      return {
        id: v.id.toString(),
        variantId: v.id.toString(),
        name: cleanConfigName(
          vDisplay.subtitle ||
            v.variantAttributes?.map((va) => va.attributeValue?.label || va.attributeValue?.value).join(' • ') ||
            v.name ||
            v.sku,
          prod
        ),
        img: vDisplay.image || prod.heroImage || prod.image,
        price: vDisplay.price,
        formattedPrice: vDisplay.formattedPrice,
        isSoldConfiguration: true,
        fakeSoldCount: Number(v.fakeSoldCount) || 0,
        inStock: checkInStock(v),
        attributes: extractVariantAttributesList(v),
      };
    });

  return [...realOrderCards, ...adminSoldConfigs];
}

/**
 * Calculates optimal text color (#ffffff vs #1a1a1a) based on background color luminance.
 */
export function getContrastTextColor(bgColor, fallbackTextColor = null) {
  if (!bgColor || typeof bgColor !== 'string') return fallbackTextColor || '#ffffff';
  const trimmed = bgColor.trim();
  let hexSource = trimmed;
  if (trimmed.includes('gradient')) {
    const hexMatch = trimmed.match(/#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b/);
    if (hexMatch) hexSource = hexMatch[0];
  }
  if (/rgba?\(/i.test(hexSource)) {
    const nums = hexSource.match(/[\d.]+/g);
    if (nums && nums.length >= 3) {
      hexSource = nums.slice(0, 3).map((n) => Math.min(255, Math.max(0, Math.round(Number(n)))).toString(16).padStart(2, '0')).join('');
    }
  }
  let hex = hexSource.replace('#', '').trim();
  if (hex.length === 3) {
    hex = hex.split('').map(c => c + c).join('');
  }
  if (hex.length !== 6) return fallbackTextColor || '#ffffff';
  const r = parseInt(hex.substring(0, 2), 16);
  const g = parseInt(hex.substring(2, 4), 16);
  const b = parseInt(hex.substring(4, 6), 16);
  const yiq = (r * 299 + g * 587 + b * 114) / 1000;
  if (yiq < 128) return '#ffffff';
  return (fallbackTextColor && fallbackTextColor !== '#1a1a1a' && fallbackTextColor !== '#000000') ? fallbackTextColor : '#1a1a1a';
}

/**
 * Returns page-specific theme colors for discover, products, or preConfigure.
 */
export function getPageTheme(product, pageName = 'discover', overrides = null) {
  if (!product) {
    return { bg: 'var(--ds-bg-primary)', textColor: 'var(--ds-text-primary)', accentColor: 'var(--ds-brand-secondary)', gradient: null };
  }

  // Support for the new PageTheme Architecture
  let pageThemeData = {};
  if (product.pageThemes && Array.isArray(product.pageThemes)) {
    const pt = product.pageThemes.find(t => t.pageName === pageName);
    if (pt && pt.themeJson) {
      try {
        pageThemeData = typeof pt.themeJson === 'string' ? JSON.parse(pt.themeJson) : pt.themeJson;
      } catch (e) {}
    }
  }

  // Legacy fallback via product.theme
  let legacyThemeConfig = {};
  if (product.themeConfig) {
    legacyThemeConfig = typeof product.themeConfig === 'string' ? JSON.parse(product.themeConfig) : product.themeConfig;
  } else if (product.theme && product.theme.startsWith('{')) {
    try { legacyThemeConfig = JSON.parse(product.theme); } catch (e) {}
  }

  const prefix = pageName;
  const customBg = (overrides && overrides[`${prefix}Bg`]) || pageThemeData.bgColor || legacyThemeConfig[`${prefix}Bg`] || product[`${prefix}Bg`];
  const customText = (overrides && overrides[`${prefix}TextColor`]) || pageThemeData.textColor || legacyThemeConfig[`${prefix}TextColor`] || product[`${prefix}TextColor`];
  const customAccent = (overrides && overrides[`${prefix}AccentColor`]) || pageThemeData.accentColor || legacyThemeConfig[`${prefix}AccentColor`] || product[`${prefix}AccentColor`];
  const customGradient = (overrides && overrides[`${prefix}Gradient`]) || pageThemeData.gradient || legacyThemeConfig[`${prefix}Gradient`] || product[`${prefix}Gradient`];

  const gradient = customGradient || (pageName === 'discover' ? product.gradient : null);
  const bg = customBg || product.bgColor || 'var(--ds-bg-primary)';
  
  let textColor = customText;
  if (!textColor) {
    if (customBg) {
      textColor = getContrastTextColor(customBg);
    } else if (product.textColor) {
      textColor = product.textColor;
    } else if (bg && !bg.trim().startsWith('var(')) {
      textColor = getContrastTextColor(bg);
    } else if (gradient && !gradient.trim().startsWith('var(')) {
      textColor = getContrastTextColor(gradient);
    } else {
      textColor = 'var(--ds-text-primary)';
    }
  }

  const accentColor = customAccent || product.accentColor || 'var(--ds-brand-secondary)';

  return { bg, textColor, accentColor, gradient };
}

/**
 * Resolves saved Founder's Pick variant IDs against an active products list
 * without triggering per-ID /variants/:id requests for deleted or stale IDs.
 */
export function resolveFounderVariants(founderIdsInput, productsList = []) {
  if (!founderIdsInput || !Array.isArray(productsList) || productsList.length === 0) {
    return [];
  }

  const rawIds = Array.isArray(founderIdsInput)
    ? founderIdsInput
    : String(founderIdsInput).split(',');

  const ids = [];
  const seenIds = new Set();
  rawIds.forEach((raw) => {
    const clean = String(raw || '').trim();
    if (clean && !seenIds.has(clean)) {
      seenIds.add(clean);
      ids.push(clean);
    }
  });

  if (ids.length === 0) return [];

  const variantById = new Map();
  productsList.forEach((product) => {
    (product?.variants || []).forEach((variant) => {
      if (variant?.id !== undefined && variant?.id !== null) {
        variantById.set(String(variant.id), {
          ...variant,
          product: variant.product || product,
        });
      }
    });
  });

  return ids.map((id) => variantById.get(id)).filter(Boolean);
}


