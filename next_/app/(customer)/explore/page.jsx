"use client";
import React, { useState, useEffect, useRef, Suspense } from 'react';
import Link from 'next/link';
import { useSearchParams, useRouter } from 'next/navigation';
import { Swiper, SwiperSlide } from 'swiper/react';
import { EffectFade, EffectCoverflow, Navigation, Pagination, FreeMode } from 'swiper/modules';
import 'swiper/css';
import 'swiper/css/navigation';
import 'swiper/css/pagination';
import 'swiper/css/effect-fade';
import 'swiper/css/effect-coverflow';
import 'swiper/css/free-mode';
import { fetchProducts, fetchProduct, fetchBoxes } from '../../../lib/api';
import { useCart } from '@/context/CartContext';
import { useWishlist } from '@/context/WishlistContext';
import { useDesignSystem } from '@/context/DesignSystemContext';
import { getFileUrl, resolveProductImage, getDisplayData, getPageTheme, cleanConfigName, buildConfiguredVariantUrl, getContrastTextColor } from '@/lib/utils';
import { trackMetaViewContent } from '@/lib/metaPixel';
import localProductsData from '../../../data/productsData';
import Footer from '@/components/Footer';
import CommunityReviewsGallery from '@/components/CommunityReviewsGallery';
import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';

if (typeof window !== 'undefined') {
  gsap.registerPlugin(ScrollTrigger);
}

function normalizeAttrKey(k) {
  if (!k) return '';
  const clean = k.toLowerCase().trim();
  if (clean.includes('dial')) return 'dial';
  if (clean.includes('belt') || clean.includes('strap')) return 'belt';
  if (clean.includes('case') || clean.includes('bracelet') || clean.includes('model') || clean.includes('color')) return 'case';
  return clean;
}

const RESERVED_QUERY_KEYS = new Set(['watch', 'mode', 'variant']);

function getProductAttributeKeys(product) {
  const keys = new Set();
  if (!product) return keys;
  (product.variants || []).forEach((v) => {
    (v.variantAttributes || []).forEach((va) => {
      const attrName = va.attributeValue?.attribute?.name;
      if (attrName) keys.add(normalizeAttrKey(attrName));
    });
  });
  (product.combinations || []).forEach((c) => {
    Object.keys(c.attrMap || {}).forEach((k) => {
      if (k) keys.add(normalizeAttrKey(k));
    });
    (c.attributes || []).forEach((a) => {
      if (a?.name) keys.add(normalizeAttrKey(a.name));
    });
  });
  return keys;
}

function extractProductSelections(searchParams, product, lowercaseValues = false) {
  const result = {};
  if (!searchParams || typeof searchParams.forEach !== 'function') return result;
  const allowedKeys = getProductAttributeKeys(product);
  searchParams.forEach((value, key) => {
    const cleanKey = String(key || '').toLowerCase().trim();
    if (!cleanKey || RESERVED_QUERY_KEYS.has(cleanKey)) return;
    const normKey = normalizeAttrKey(cleanKey);
    if (!allowedKeys.has(normKey)) return;
    const cleanVal = String(value ?? '').trim();
    if (!cleanVal) return;
    result[normKey] = lowercaseValues ? cleanVal.toLowerCase() : cleanVal;
  });
  return result;
}

export function DiscoverContent({ isConfiguredMode = false }) {
  const searchParams = useSearchParams();
  const router = useRouter();
  const { addToCart } = useCart();
  const { toggleWishlist, isInWishlist } = useWishlist();
  const { productOverrides } = useDesignSystem();
  const watchId = searchParams?.get ? searchParams.get('watch') : null;
  const mode = searchParams?.get ? searchParams.get('mode') : null;
  const isGeneralMode = mode === 'all';

  const [productsData, setProductsData] = useState([]);
  const [loading, setLoading] = useState(true);
  const [scrollDir, setScrollDir] = useState('up');
  const [isScrolled, setIsScrolled] = useState(false);
  const [activeModalData, setActiveModalData] = useState(null);
  const [activeSpecGroup, setActiveSpecGroup] = useState(null);
  const [activeSection, setActiveSection] = useState('hero');
  const [isAdded, setIsAdded] = useState(false);
  const [addedBelts, setAddedBelts] = useState({});
  const [previewTheme, setPreviewTheme] = useState(null);
  const [activeComboIndex, setActiveComboIndex] = useState(0);
  const [selectedAngleSrc, setSelectedAngleSrc] = useState(null);
  const heroSwiperRef = useRef(null);
  const lastScrollY = useRef(0);
  const heroRef = useRef(null);
  const strapsSectionRef = useRef(null);
  const strapsTrackRef = useRef(null);

  useEffect(() => {
    setSelectedAngleSrc(null);
  }, [watchId, searchParams ? searchParams.toString() : '', activeComboIndex]);

  useEffect(() => {
    const handleMessage = (event) => {
      if (event.data && event.data.type === 'PREVIEW_PRODUCT_THEME') {
        setPreviewTheme(event.data.payload || {});
      }
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || loading) return;
    if (window.innerWidth <= 768) return; // Desktop only

    const section = strapsSectionRef.current;
    const track = strapsTrackRef.current;
    if (!section || !track) return;

    let ctx;
    const timer = setTimeout(() => {
      const getScrollAmount = () => {
        return track.scrollWidth - window.innerWidth + 120;
      };

      const scrollAmount = getScrollAmount();
      if (scrollAmount <= 0) return;

      ctx = gsap.context(() => {
        gsap.to(track, {
          x: () => -getScrollAmount(),
          ease: 'none',
          scrollTrigger: {
            trigger: section,
            pin: true,
            scrub: 1,
            start: 'top top',
            end: () => `+=${getScrollAmount() + 400}`,
            invalidateOnRefresh: true,
          }
        });
      }, section);
    }, 400);

    return () => {
      clearTimeout(timer);
      if (ctx) ctx.revert();
    };
  }, [loading, productsData, watchId]);

  useEffect(() => {
    const loadData = async () => {
      try {
        const [prodRes, boxesRes] = await Promise.all([
          fetchProducts(),
          fetchBoxes().catch(() => null)
        ]);
        if (prodRes) {
          const actualData = prodRes.data || (Array.isArray(prodRes) ? prodRes : []);
          const rawBoxes = boxesRes?.data || [];
          const universalBoxes = rawBoxes.filter(b => b.isActive).map(b => {
            const bxImg = b.image?.url || b.image?.filePath || b.image?.path || b.image?.fileName || (typeof b.image === 'string' ? b.image : null);
            return {
              id: b.id,
              name: b.name,
              price: b.price || 0,
              stock: b.stock || 0,
              image: bxImg ? getFileUrl(bxImg) : null
            };
          });
          const hexToRgb = (hex) => {
            if (!hex || typeof hex !== 'string' || !hex.trim().startsWith('#')) return '196, 163, 90';
            const cleanHex = hex.trim().replace('#', '');
            if (cleanHex.length !== 6) return '196, 163, 90';
            const r = parseInt(cleanHex.substring(0, 2), 16);
            const g = parseInt(cleanHex.substring(2, 4), 16);
            const b = parseInt(cleanHex.substring(4, 6), 16);
            return `${r}, ${g}, ${b}`;
          };

          const mapped = actualData.map(p => {
            const display = getDisplayData(p);
            const pageTheme = getPageTheme(p, 'discover');
            return {
              ...p,
              ...display,
              heroBgImage: display.heroBgImage,
              id: p.id.toString(),
              variantId: display.variantId,
              heroImage: display.image, // Resolve heroImage using display logic
              title: p.name || display.name || 'Atlas Legacy',
              name: p.name || display.name || 'Atlas Legacy',
              subtitle: display.subtitle || 'Luxury Collection',
              description: p.shortDescription || p.description || '',
              longDesc: p.description || p.shortDescription || 'Experience the pinnacle of watchmaking with our masterfully crafted timepiece.',
              theme: p.theme || 'champagne',
              accentColor: pageTheme.accentColor,
              accentRgb: hexToRgb(pageTheme.accentColor),
              mistColor: p.mistColor || '',
              mistRgb: hexToRgb(p.mistColor || pageTheme.accentColor),
              textColor: pageTheme.textColor,
              bgColor: pageTheme.bg,
              gradient: pageTheme.gradient,
              videoUrl: p.videoUrl || null,
              heritageText: p.heritageText || 'Founded on the principles of precision and timeless elegance, Fylex has been at the forefront of horological innovation for generations.',
              sold: (p.soldCount !== undefined && p.soldCount !== null) ? p.soldCount : Math.min((p.id % 100) + 120, p.qty || p.stockCount || 500),
              totalStock: p.qty || p.stockCount || 500,
              galleryImages: (p.productMedia?.length > 0)
                ? p.productMedia
                  .filter(m => m.type === 'GALLERY')
                  .sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0))
                  .map(m => {
                    let mPath = m.media?.url || (m.media?.fileName ? `/uploads/${m.media.fileName}` : '');
                    return getFileUrl(mPath);
                  }).filter(Boolean)
                : (p.images || []).map(img => getFileUrl(img.startsWith('http') || img.startsWith('/') ? img : `/uploads/${img}`)),
              combinations: (() => {
                const isVInStock = (v) => {
                  if (!v) return false;
                  if (v.isActive === false || v.isAvailable === false) return false;
                  if (v.status === 'OUT_OF_STOCK' || v.status === 'INACTIVE') return false;
                  const qty = Number(v.qty !== undefined ? v.qty : (v.stock !== undefined ? v.stock : 1));
                  const reserved = Number(v.reservedQuantity || 0);
                  return (qty - reserved) > 0;
                };
                const rawV = p.variants || [];
                const inStockV = rawV.filter(isVInStock);
                const vPool = inStockV.length > 0 ? inStockV : rawV;

                return vPool.map(v => {
                  const vDisplay = getDisplayData(p, v);
                  const attrMap = {};
                  (v.variantAttributes || []).forEach(va => {
                    const normKey = normalizeAttrKey(va.attributeValue?.attribute?.name);
                    const val = va.attributeValue?.label || va.attributeValue?.value || '';
                    if (normKey && val) {
                      attrMap[normKey] = val;
                    }
                  });

                  return {
                    id: v.id.toString(),
                    variantId: v.id.toString(),
                    name: cleanConfigName(vDisplay.subtitle || v.variantAttributes?.map(va => va.attributeValue?.label).join(' • ') || v.name || v.sku, p),
                    img: vDisplay.image || resolveProductImage(p, v),
                    price: vDisplay.price,
                    formattedPrice: vDisplay.formattedPrice,
                    isSoldConfiguration: Boolean(v.isSoldConfiguration === true || v.isSoldConfiguration === 1 || v.isSoldConfiguration === 'true'),
                    fakeSoldCount: Number(v.fakeSoldCount) || 0,
                    inStock: isVInStock(v),
                    attrMap: attrMap,
                    attributes: v.variantAttributes?.map(va => ({
                      name: va.attributeValue?.attribute?.name?.toLowerCase(),
                      value: va.attributeValue?.label || va.attributeValue?.value || ''
                    })) || [],
                    variant: v
                  };
                });
              })(),
              specs: (() => {
                const specsObj = {};
                if (Array.isArray(p.specifications) && p.specifications.length > 0) {
                  p.specifications.forEach(s => {
                    const gName = s.specification?.groups?.[0]?.group?.name || s.groupName || 'Technical Specifications';
                    const label = s.specification?.name || s.name || s.label || s.key || 'Feature';
                    const value = s.value || s.val || '-';
                    if (!specsObj[gName]) specsObj[gName] = [];
                    specsObj[gName].push({ label, value });
                  });
                }
                if (Object.keys(specsObj).length === 0) {
                  return {
                    "Model Architecture & Case": [
                      { label: "Model Case", value: `${p.name || 'Fylex Timepiece'}, 40 mm, Oystersteel & Precious Gold` },
                      { label: "Bezel", value: "Fluted, 18 ct Gold / Diamond-set" },
                      { label: "Water Resistance", value: "Waterproof to 100 metres / 330 feet" }
                    ],
                    "Movement & Precision": [
                      { label: "Movement", value: "Perpetual, mechanical, self-winding" },
                      { label: "Calibre", value: "Fylex 3255 Manufacture Precision" },
                      { label: "Precision", value: "-2/+2 sec/day, after casing" },
                      { label: "Power Reserve", value: "Approximately 70 hours" }
                    ],
                    "Bracelet & Clasp": [
                      { label: "Bracelet", value: "President, semi-circular three-piece links" },
                      { label: "Clasp", value: "Concealed folding Crownclasp" }
                    ]
                  };
                }
                return specsObj;
              })(),
              productBelts: (p.productBelts || []).filter(pb => (pb.belt?.stock === undefined || pb.belt?.stock > 0)).map(pb => {
                const bImg = pb.belt?.image?.url || pb.belt?.image?.filePath || pb.belt?.image?.path || pb.belt?.image?.fileName || (typeof pb.belt?.image === 'string' ? pb.belt?.image : null);
                return {
                  id: pb.belt.id,
                  name: pb.belt.name,
                  price: pb.belt.price,
                  stock: pb.belt.stock,
                  image: bImg ? getFileUrl(bImg) : null
                };
              }),
              productBoxes: universalBoxes,
              totalSoldConfigurations: (p.variants || []).reduce((sum, v) => sum + (v.fakeSoldCount || 0), 0)
            };
          });
          setProductsData(mapped);
        }
      } catch (err) {
        console.error("Discover loadData error:", err);
      } finally {
        setLoading(false);
      }
    };
    loadData();
  }, []);

  useEffect(() => {
    const handleScroll = () => {
      const currentScrollY = window.scrollY;
      setIsScrolled(currentScrollY > 60);

      if (currentScrollY > lastScrollY.current && currentScrollY > 60) {
        setScrollDir('down');
      } else {
        setScrollDir('up');
      }
      lastScrollY.current = currentScrollY;
    };
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  // Intersection Observer for Section Pagination
  useEffect(() => {
    if (loading) return;

    const sections = ['hero', 'description', 'specs', 'heritage'];
    const observerOptions = {
      root: null,
      rootMargin: '-49% 0px -49% 0px',
      threshold: 0
    };

    const handleIntersect = (entries) => {
      entries.forEach(entry => {
        if (entry.isIntersecting) {
          setActiveSection(entry.target.id);
        }
      });
    };

    const observer = new IntersectionObserver(handleIntersect, observerOptions);

    // We need a small timeout to ensure the DOM is fully ready after loading
    const timeoutId = setTimeout(() => {
      sections.forEach(id => {
        const el = document.getElementById(id);
        if (el) observer.observe(el);
      });
    }, 100);

    return () => {
      observer.disconnect();
      clearTimeout(timeoutId);
    };
  }, [loading, watchId]); // Re-run on watch change as sections might re-render
  const openInfoModal = async (p) => {
    const rawList = (p.combinations && p.combinations.length > 0) 
      ? p.combinations 
      : (p.variants || []).map(v => {
          const vDisplay = getDisplayData(p, v);
          return {
            id: v.id.toString(),
            name: cleanConfigName(vDisplay.subtitle || v.variantAttributes?.map(va => va.attributeValue?.label || va.attributeValue?.value).join(' • ') || v.name || v.sku, p),
            img: vDisplay.image,
            price: vDisplay.price,
            formattedPrice: vDisplay.formattedPrice,
            isSoldConfiguration: Boolean(v.isSoldConfiguration === true || v.isSoldConfiguration === 1 || v.isSoldConfiguration === 'true'),
            fakeSoldCount: Number(v.fakeSoldCount) || 0,
            attributes: v.variantAttributes?.map(va => ({
              name: (va.attributeValue?.attribute?.name || '').toLowerCase(),
              value: va.attributeValue?.label || va.attributeValue?.value
            })) || []
          };
        });

    const soldConfigs = rawList
      .filter(combo => Boolean(
        combo.isSoldConfiguration === true || 
        combo.isSoldConfiguration === 1 || 
        combo.isSoldConfiguration === 'true' ||
        p.isSoldConfiguration === true
      ))
      .map(combo => ({
        ...combo,
        isProduct: false
      }));

    setActiveModalData({ ...p, combinations: soldConfigs });

    try {
      const res = await fetchProduct(p.id);
      const fullProduct = (res && res.data) ? res.data : p;
      const rawVariants = fullProduct.variants || p.variants || [];

      const freshSold = rawVariants
        .filter(v => Boolean(
          v.isSoldConfiguration === true || 
          v.isSoldConfiguration === 1 || 
          v.isSoldConfiguration === 'true' ||
          fullProduct.isSoldConfiguration === true
        ))
        .map(v => {
          const vDisplay = getDisplayData(fullProduct, v);
          return {
            id: v.id.toString(),
            variantId: v.id.toString(),
            name: cleanConfigName(vDisplay.subtitle || v.variantAttributes?.map(va => va.attributeValue?.label || va.attributeValue?.value).join(' • ') || v.name || v.sku, fullProduct),
            img: vDisplay.image || fullProduct.heroImage || fullProduct.image,
            price: vDisplay.price,
            formattedPrice: vDisplay.formattedPrice,
            isSoldConfiguration: true,
            fakeSoldCount: Number(v.fakeSoldCount) || 0,
            attributes: v.variantAttributes?.map(va => ({
              name: (va.attributeValue?.attribute?.name || '').toLowerCase(),
              value: va.attributeValue?.label || va.attributeValue?.value
            })) || [],
            isProduct: false
          };
        });

      setActiveModalData((prev) =>
        prev && String(prev.id) === String(p.id)
          ? { ...fullProduct, combinations: freshSold }
          : prev
      );
    } catch (e) {
      console.warn('Failed to pre-fetch fresh explore product modal data', e);
    }
  };
  const closeInfoModal = () => setActiveModalData(null);

  const handleComboClick = (combo) => {
    closeInfoModal();
    setSelectedAngleSrc(null);
    if (combo.isProduct) {
      router.push(`/explore?watch=${combo.id}`);
      return;
    }
    const targetProductId = activeModalData?.id || product?.id || watchId;
    const targetUrl = buildConfiguredVariantUrl(targetProductId, combo, '/configured');
    router.push(targetUrl);
  };

  const handleBookNow = () => {
    let targetVariant = null;
    const variants = product?.variants || [];
    const activeVarId = activeDisplayVariantId || searchParams.get('variant');

    if (activeVarId && variants.length > 0) {
      targetVariant = variants.find(v => v.id.toString() === activeVarId.toString());
    }

    if (!targetVariant && variants.length > 0) {
      const selectionsLocal = extractProductSelections(searchParams, product, true);
      if (Object.keys(selectionsLocal).length > 0) {
        targetVariant = variants.find(v => {
          const vAttrs = v.variantAttributes || [];
          if (vAttrs.length === 0) return false;
          return Object.keys(selectionsLocal).every(normKey => {
            const va = vAttrs.find(a => normalizeAttrKey(a.attributeValue?.attribute?.name) === normKey);
            return va && (va.attributeValue?.label || '').toLowerCase().trim() === selectionsLocal[normKey];
          });
        });
      }
    }

    if (!targetVariant && variants.length > 0) {
      targetVariant = variants[0];
    }

    if (targetVariant) {
      addToCart(targetVariant.id.toString(), 1, { title: product.name });
      setIsAdded(true);
    } else {
      alert("This timepiece is currently unavailable for purchase.");
    }
  };

  // Scroll to top on product change
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [watchId]);

  // Fire Meta Pixel ViewContent with INR value when timepiece loads or switches
  const viewedKeyRef = useRef('');
  useEffect(() => {
    if (loading || !productsData || productsData.length === 0) return;
    const curProduct =
      productsData.find(
        (p) =>
          p.id === watchId ||
          p.slug === watchId ||
          (p.id !== undefined && p.id !== null && watchId !== undefined && watchId !== null && p.id.toString() === watchId.toString()),
      ) || productsData[0];
    if (!curProduct) return;

    const vParam = searchParams?.get ? searchParams.get('variant') : null;
    const variantsList = curProduct.variants || [];
    const matchedVar = vParam
      ? variantsList.find((v) => String(v.id) === String(vParam))
      : variantsList[0];

    const rawPrice =
      Number(matchedVar?.price || matchedVar?.sellingPrice || curProduct.rawPrice || curProduct.sellingPrice || 0) ||
      Number(String(curProduct.price || '').replace(/[^\d.]/g, '')) ||
      0;
    const key = `${curProduct.id}_${matchedVar?.id || 'default'}`;
    if (viewedKeyRef.current === key) return;
    viewedKeyRef.current = key;

    trackMetaViewContent({
      id: matchedVar?.id || curProduct.id,
      sku: matchedVar?.sku || curProduct.sku || `FYLEX-${curProduct.id}`,
      name: curProduct.title || curProduct.name || 'FYLEX Timepiece',
      value: rawPrice,
    });
  }, [loading, productsData, watchId, searchParams]);

  // Synchronize swiper position if activeVariant changes externally or product loads
  useEffect(() => {
    const curProduct = productsData.find(p => 
      p.id === watchId || 
      p.slug === watchId || 
      (p.id !== undefined && p.id !== null && watchId !== undefined && watchId !== null && p.id.toString() === watchId.toString())
    ) || productsData[0];
    const combos = curProduct?.combinations || [];
    if (combos.length > 0) {
      let targetIdx = 0;
      const vParam = searchParams?.get ? searchParams.get('variant') : null;
      if (vParam) {
        const vIdx = combos.findIndex(c => 
          c.id?.toString() === vParam?.toString() || 
          c.variantId?.toString() === vParam?.toString()
        );
        if (vIdx !== -1) targetIdx = vIdx;
      } else {
        const searchAttrMap = extractProductSelections(searchParams, curProduct, true);
        if (Object.keys(searchAttrMap).length > 0) {
          const attrIdx = combos.findIndex(c => {
            const cMap = c.attrMap || {};
            return Object.keys(searchAttrMap).every(k => (cMap[k] || '').toLowerCase().trim() === searchAttrMap[k]);
          });
          if (attrIdx !== -1) targetIdx = attrIdx;
        }
      }
      setActiveComboIndex(targetIdx);
      if (heroSwiperRef.current && !heroSwiperRef.current.destroyed && heroSwiperRef.current.realIndex !== targetIdx) {
        try {
          if (heroSwiperRef.current.params?.loop) {
            heroSwiperRef.current.slideToLoop(targetIdx, 0);
          } else {
            heroSwiperRef.current.slideTo(targetIdx, 0);
          }
        } catch (e) {}
      }
    }
  }, [productsData, watchId, searchParams ? searchParams.toString() : '']);

  if (loading) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#fff' }}>
        <div className="loading-state">Initializing Experience...</div>
      </div>
    );
  }

  // Default to first if no watchId is provided or product not found
  const productIndex = productsData.findIndex(p => 
    p.id === watchId || 
    p.slug === watchId || 
    (p.id !== undefined && p.id !== null && watchId !== undefined && watchId !== null && p.id.toString() === watchId.toString())
  );
  const initialIndex = productIndex !== -1 ? productIndex : 0;
  const product = productsData[initialIndex];

  if (!product) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: "'Inter', sans-serif" }}>
        <div style={{ textAlign: 'center' }}>
          <h2 style={{ fontSize: '2rem', marginBottom: '1rem' }}>No Products Available</h2>
          <p style={{ color: '#888', marginBottom: '2rem' }}>We are currently updating our collection. Please check back soon.</p>
          <Link href="/" style={{ color: '#1a1a1a', fontWeight: 600 }}>← Back to Home</Link>
        </div>
      </div>
    );
  }

  // ── LIVE PREVIEW INTERCEPT ──
  if (productOverrides) {
    product.bgColor = productOverrides.discoverBg || product.bgColor;
    product.textColor = productOverrides.discoverTextColor || product.textColor;
    product.accentColor = productOverrides.discoverAccentColor || product.accentColor;
    product.gradient = productOverrides.discoverGradient || product.gradient;
  }

  // ── DYNAMIC VARIANT MATCHING & RESOLUTION (Runs BEFORE image assignment) ──
  const selections = extractProductSelections(searchParams, product);
  const variantIdParam = searchParams?.get ? searchParams.get('variant') : null;

  const hasSelections = Object.keys(selections).length > 0;
  let matchingVariant = null;

  if (variantIdParam) {
    matchingVariant = (product.variants || []).find(v => v.id?.toString() === variantIdParam?.toString()) || null;
  }

  if (!matchingVariant && hasSelections) {
    matchingVariant = (product.variants || []).find(v => {
      const vAttrs = v.variantAttributes || [];
      if (vAttrs.length === 0) return false;

      return Object.keys(selections).every(normKey => {
        const va = vAttrs.find(a => normalizeAttrKey(a.attributeValue?.attribute?.name) === normKey);
        return va && va.attributeValue?.label?.toLowerCase().trim() === selections[normKey].toLowerCase().trim();
      });
    });

    if (!matchingVariant && (product.variants || []).length > 0) {
      let bestScore = -1;
      (product.variants || []).forEach(v => {
        const vAttrs = v.variantAttributes || [];
        let score = 0;
        Object.keys(selections).forEach(normKey => {
          const va = vAttrs.find(a => normalizeAttrKey(a.attributeValue?.attribute?.name) === normKey);
          if (va && va.attributeValue?.label?.toLowerCase().trim() === selections[normKey].toLowerCase().trim()) {
            score += 1;
          }
        });
        if (score > bestScore && score > 0) {
          bestScore = score;
          matchingVariant = v;
        }
      });
    }
  }

  const activeVariant = matchingVariant || (product.variants || []).find(v => v.isPrimary || v.isDefault) || (product.variants || [])[0];

  if (activeVariant) {
    const vDisplay = getDisplayData(product, activeVariant);
    product.currentVariantId = activeVariant.id.toString();
    product.variantName = vDisplay.subtitle;
    product.price = vDisplay.price;
    product.formattedPrice = vDisplay.formattedPrice;
    product.isSoldConfiguration = Boolean(
      activeVariant.isSoldConfiguration === true || 
      activeVariant.isSoldConfiguration === 1 || 
      activeVariant.isSoldConfiguration === 'true' ||
      product.isSoldConfiguration === true ||
      (product.variants || []).some(v => v.isSoldConfiguration === true || v.isSoldConfiguration === 1 || v.isSoldConfiguration === 'true')
    );
    product.fakeSoldCount = Number(activeVariant.fakeSoldCount) || Number(product.fakeSoldCount) || (product.variants || []).find(v => (v.fakeSoldCount || 0) > 0)?.fakeSoldCount || 0;
    
    // Always resolve primary image for active variant
    const primaryImg = resolveProductImage(product, activeVariant) || resolveProductImage(product);
    product.heroImage = primaryImg;
    product.image = primaryImg;
    product.heroBgImage = vDisplay.heroBgImage;

    const vGallery = (activeVariant.variantImages || [])
      .map(vi => {
        const m = vi.media || vi;
        const p = m?.url || m?.filePath || m?.path || (m?.fileName ? `/uploads/${m.fileName}` : (typeof m === 'string' ? m : ''));
        return getFileUrl(p);
      })
      .filter(Boolean);

    if (vGallery.length > 0) {
      product.galleryImages = vGallery;
    }
  }

  const hasConfig = Object.keys(selections).length > 0;
  const isConfiguredView = Boolean(isConfiguredMode || hasConfig);
  if (!isConfiguredView) {
    product.heroBgImage = null;
  }

  // ── HERO CONFIGURATION CAROUSEL STATE & LOGIC ──
  const productCombos = product?.combinations || [];

  // Determine initial combo index based on URL variant or activeVariant
  const initialComboIndex = (() => {
    if (productCombos.length > 0) {
      if (variantIdParam) {
        const vIdx = productCombos.findIndex(c => 
          c.id?.toString() === variantIdParam?.toString() || 
          c.variantId?.toString() === variantIdParam?.toString()
        );
        if (vIdx !== -1) return vIdx;
      }
      if (activeVariant) {
        const aIdx = productCombos.findIndex(c => 
          c.id?.toString() === activeVariant.id?.toString() || 
          c.variantId?.toString() === activeVariant.id?.toString()
        );
        if (aIdx !== -1) return aIdx;
      }
    }
    return 0;
  })();

  // Match activeVariant against combinations list if present
  const matchedCombo = (activeVariant && productCombos.length > 0)
    ? productCombos.find(c => 
        c.id?.toString() === activeVariant.id?.toString() || 
        c.variantId?.toString() === activeVariant.id?.toString()
      )
    : null;

  const isMissingSelectedVariant = Boolean(variantIdParam && activeVariant && !matchedCombo);
  const showHeroCarousel = !isConfiguredView && !isMissingSelectedVariant && productCombos.length > 1;

  const fallbackCombo = activeVariant ? {
    id: activeVariant.id?.toString(),
    variantId: activeVariant.id?.toString(),
    name: product?.variantName,
    img: product?.heroImage,
    price: product?.price,
    formattedPrice: product?.formattedPrice,
    attrMap: selections,
    variant: activeVariant
  } : null;

  // In carousel mode, activeComboIndex follows user swipes; in configured/single view, activeVariant drives state
  const currentCombo = showHeroCarousel
    ? ((productCombos.length > 0 && productCombos[activeComboIndex])
        ? productCombos[activeComboIndex]
        : (matchedCombo || productCombos[initialComboIndex] || fallbackCombo))
    : (matchedCombo || fallbackCombo || productCombos[initialComboIndex] || productCombos[activeComboIndex] || null);

  const resolvedVariant = showHeroCarousel
    ? (currentCombo?.variant || activeVariant)
    : (activeVariant || currentCombo?.variant);

  const activeDisplayData = product ? getDisplayData(product, resolvedVariant) : null;

  const activeDisplayHeroImg = showHeroCarousel
    ? (currentCombo?.img || activeDisplayData?.image || product?.heroImage)
    : (product?.heroImage || currentCombo?.img);

  const activeDisplayPrice = showHeroCarousel
    ? (currentCombo?.formattedPrice || activeDisplayData?.formattedPrice || product?.formattedPrice || (typeof product?.price === 'number' ? `₹ ${product.price.toLocaleString('en-IN')}` : product?.price) || '₹ 25,000')
    : (product?.formattedPrice || currentCombo?.formattedPrice || (typeof product?.price === 'number' ? `₹ ${product.price.toLocaleString('en-IN')}` : product?.price) || '₹ 25,000');

  const activeDisplaySelections = isConfiguredView
    ? (Object.keys(selections).length > 0 ? selections : (currentCombo?.attrMap || {}))
    : ((currentCombo?.attrMap && Object.keys(currentCombo.attrMap).length > 0) ? currentCombo.attrMap : selections);

  const activeDisplayVariantId = showHeroCarousel
    ? (currentCombo?.variantId || currentCombo?.id || activeVariant?.id?.toString())
    : (activeVariant?.id?.toString() || currentCombo?.variantId || currentCombo?.id);

  const hasDisplayConfig = Boolean(hasConfig || Object.keys(activeDisplaySelections).length > 0);

  // Normalize image paths for angle key matching safely without throwing on null
  const normalizeKey = (url) => {
    if (!url) return '';
    try {
      const str = typeof url === 'string' ? url : (url?.url || url?.path || url?.filePath || url?.fileName || '');
      if (!str || typeof str !== 'string') return '';
      const clean = str.split('?')[0].split('#')[0];
      return clean.split('/').pop().split('\\').pop() || clean;
    } catch (e) {
      return '';
    }
  };

  // Build the 3 angle photos list (strictly scoped to THIS specific variant only)
  const activeVarObj = resolvedVariant;
  const basePrimary = activeDisplayHeroImg;
  const seenAngleKeys = new Set();
  const sideList = [];

  const comboVarImgs = (activeVarObj?.variantImages || []).map(vi => {
    try {
      const m = vi.media || vi;
      const p = m?.url || m?.filePath || m?.path || (m?.fileName ? `/uploads/${m.fileName}` : (typeof m === 'string' ? m : ''));
      return getFileUrl(p);
    } catch (e) {
      return null;
    }
  }).filter(Boolean);

  // Strictly use ONLY images of this specific variant; never include other variants or generic product gallery
  const variantOnlyImages = [basePrimary, ...comboVarImgs];

  variantOnlyImages.forEach(img => {
    if (!img) return;
    try {
      const fullUrl = getFileUrl(img);
      if (!fullUrl || typeof fullUrl !== 'string') return;
      const key = normalizeKey(fullUrl || img);
      if (key && !seenAngleKeys.has(key)) {
        seenAngleKeys.add(key);
        sideList.push(fullUrl);
      }
    } catch (e) {}
  });

  const currentDisplayedWatch = selectedAngleSrc || activeDisplayHeroImg || product?.heroImage;

  // ── THEME & SHOWCASE IMAGE RESOLUTION (Computed AFTER activeVariant updates product.heroImage) ──
  let parsedTheme = {};
  if (product?.theme) {
    try {
      parsedTheme = typeof product.theme === 'string' ? JSON.parse(product.theme) : (product.theme || {});
    } catch (e) {}
  }

  const getImgUrl = (img) => {
    if (!img) return null;
    if (typeof img === 'string') return getFileUrl(img);
    const u = img.url || img.filePath || img.path || (img.fileName ? `uploads/${img.fileName}` : '');
    return getFileUrl(u);
  };

  const activeHeroImg = (previewTheme?.exploreHeroImage !== undefined && previewTheme?.exploreHeroImage !== null) 
    ? previewTheme.exploreHeroImage 
    : (parsedTheme.exploreHeroImage || product.exploreHeroImage);

  const activeStoryImg = (previewTheme?.exploreStoryImage !== undefined && previewTheme?.exploreStoryImage !== null) 
    ? previewTheme.exploreStoryImage 
    : (parsedTheme.exploreStoryImage || product.exploreStoryImage);

  const activeSpecsImg = (previewTheme?.exploreSpecsImage !== undefined && previewTheme?.exploreSpecsImage !== null) 
    ? previewTheme.exploreSpecsImage 
    : (parsedTheme.exploreSpecsImage || product.exploreSpecsImage);

  const displayHeroImg = (!isConfiguredMode && getImgUrl(activeHeroImg)) ? getImgUrl(activeHeroImg) : product.heroImage;
  const displayStoryImg = isConfiguredMode ? product.heroImage : (getImgUrl(activeStoryImg) || product.galleryImages?.[0] || product.heroImage);
  const displaySpecsImg = isConfiguredMode ? product.heroImage : (getImgUrl(activeSpecsImg) || product.galleryImages?.[1] || product.galleryImages?.[0] || product.heroImage);
  const effectiveImageCount = 3;
  const materialParam = searchParams?.get ? searchParams.get('material') : null;
  const bezelParam = searchParams?.get ? searchParams.get('bezel') : null;
  const dialParam = searchParams?.get ? searchParams.get('dial') : null;

  // Dynamic config map derived from product variants if possible, with hardcoded fallbacks for featured looks
  const configMap = {
    materials: {
      "Yellow Gold": { img: '/assets/fylex-watch-v2/goldwatch.png', desc: '18 ct yellow gold, our proprietary alloy, offers an unmistakable radiance and a majestic presence on the wrist.' },
      "White Gold": { img: '/assets/fylex-watch-v2/white-gold.png', desc: 'Crafted with 18 ct white gold, this finish provides a discreet yet profound sense of luxury, shimmering with a cold, pure light.' },
      "Everose gold": { img: '/assets/fylex-watch-v2/everose-gold.png', desc: 'Our exclusive 18 ct pink gold alloy, Everose gold, preserves the pink beauty of the watch through years of exposure.' },
      "Premium": { img: '/assets/fylex-watch-v2/premium.png', desc: 'The ultimate expression of our manufacture, the premium finish combines our most rare alloys for a truly one-of-a-kind luster.' }
    },
    bezels: {
      "Fluted": { img: '/assets/fylex-watch-v2/Flutted.png', desc: 'The fluted bezel, a signature mark of distinction, was originally designed for waterproofness but has become a purely aesthetic masterpiece.' },
      "Brilliant Diamond set": { img: '/assets/fylex-watch-v2/brilliant-diamond-set.png', desc: 'Each diamond is meticulously selected and set by hand to ensure a symphony of light and brilliance that captures every gaze.' }
    },
    dials: {
      "Olive Green": { img: '/assets/fylex-watch-v2/Olive-green-dial.png', desc: 'A deep, sunray-finished olive green dial that symbolizes growth and the eternal spirit of the Fylex collection.' },
      "Chocolate": { img: '/assets/fylex-watch-v2/Chocolate-dial.png', desc: 'The rich chocolate brown dial offers a warm, sophisticated contrast to the precious metals of the case and bracelet.' },
      "Meteorite": { img: '/assets/fylex-watch-v2/metoritedial.png', desc: 'Forged in the heart of distant stars, the meteorite dial features unique natural patterns that make your timepiece truly unique.' },
      "Diamond-paved": { img: '/assets/fylex-watch-v2/Diamondpavedial.png', desc: 'A breathtaking landscape of light, the diamond-paved dial is a testament to our gem-setting prowess and dedication to opulence.' }
    }
  };

  // Attempt to find images from actual variants if not in hardcoded map
  const findVariantImg = (attrName, valName) => {
    // Try to find the variant that matches the current selection as closely as possible
    const currentSelections = selections || {};
    const match = (product.variants || []).find(v => {
      const vAttrs = v.variantAttributes || [];
      // Must have the target attribute value
      const hasTarget = vAttrs.some(va =>
        va.attributeValue?.attribute?.name?.toLowerCase() === attrName.toLowerCase() &&
        va.attributeValue?.label === valName
      );
      if (!hasTarget) return false;

      // Try to match other current selections too
      return vAttrs.every(va => {
        const aName = va.attributeValue?.attribute?.name?.toLowerCase();
        if (aName === attrName.toLowerCase()) return true; // already checked
        if (currentSelections[aName]) {
          return va.attributeValue?.label === currentSelections[aName];
        }
        return true;
      });
    });

    const vImg = match?.variantImages?.find(vi => vi.type === 'GALLERY')?.media || match?.variantImages?.find(vi => vi.type === 'MAIN')?.media || match?.variantImages?.[0]?.media;
    if (!vImg) return null;
    let vPath = vImg.url || vImg.path || (vImg.fileName ? `/uploads/${vImg.fileName}` : '');
    if (vPath && !vPath.startsWith('http') && !vPath.startsWith('/') && !vPath.startsWith('data:')) {
      vPath = `/uploads/${vPath}`;
    }
    return getFileUrl(vPath);
  };

  const activeBgColor = isConfiguredMode
    ? (previewTheme?.preConfigureBg || product?.bgColor || '#ffffff')
    : (previewTheme?.discoverBg || product?.gradient || product?.bgColor || '#ffffff');

  const rawTextOverride = isConfiguredMode
    ? (previewTheme?.preConfigureTextColor || (previewTheme?.preConfigureBg ? null : product?.textColor))
    : (previewTheme?.discoverTextColor || (previewTheme?.discoverBg ? null : product?.textColor));

  const surfaceContrast = (activeBgColor && !String(activeBgColor).trim().startsWith('var('))
    ? getContrastTextColor(activeBgColor)
    : '#FFF6ED';

  const activeTextColor = (rawTextOverride && rawTextOverride !== 'var(--ds-text-primary)')
    ? rawTextOverride
    : surfaceContrast;

  const isLightPageBg = (activeBgColor && !String(activeBgColor).trim().startsWith('var('))
    ? getContrastTextColor(activeBgColor) === '#1a1a1a'
    : false;
  const heroHasDarkBg = Boolean(product?.heroBgImage);
  const heroResolvedTextColor = heroHasDarkBg ? '#ffffff' : activeTextColor;
  const heroPillHex = (heroResolvedTextColor && /^#[0-9a-fA-F]{6}$/.test(heroResolvedTextColor.trim()))
    ? heroResolvedTextColor.trim()
    : (isLightPageBg ? '#1a1a1a' : '#ffffff');
  const activeDisplaySubtitle = activeDisplayData?.subtitle || currentCombo?.name || product?.variantName || product?.subtitle || 'Crafted with passion';

  const activeAccentColor = isConfiguredMode
    ? (previewTheme?.preConfigureAccentColor || product?.accentColor || '#c4a35a')
    : (previewTheme?.discoverAccentColor || product?.accentColor || '#c4a35a');

  const safeThemeClass = (product?.theme && typeof product.theme === 'string' && !product.theme.trim().startsWith('{'))
    ? product.theme
    : 'champagne';

  return (
    <div className={`cfg-page section-${safeThemeClass} ${isConfiguredView ? 'is-configured' : ''}`}>
      <style>{`
        .cfg-page {
          font-family: 'Inter', sans-serif;
          color: ${activeTextColor};
          background: ${activeBgColor};
          overflow-x: hidden;
        }
        .cfg-page.is-configured {
          background: ${activeBgColor};
          color: ${activeTextColor};
        }
        .cfg-page.is-configured .cfg-heritage-section,
        .cfg-page.is-configured .cfg-desc-section {
          background: ${activeBgColor} !important;
        }
        .cfg-page.is-configured .cfg-details-title,
        .cfg-page.is-configured .cfg-details-price {
          color: ${heroResolvedTextColor} !important;
        }
        .cfg-page.is-configured .cfg-desc-heading,
        .cfg-page.is-configured .cfg-desc-text,
        .cfg-page.is-configured .cfg-heritage-heading,
        .cfg-page.is-configured .cfg-heritage-text {
          color: ${activeTextColor} !important;
        }
        .cfg-page.is-configured .cfg-details-specs {
          color: ${heroResolvedTextColor} !important;
          opacity: 0.75;
        }
        .cfg-page.is-configured .cfg-heritage-eyebrow {
          color: ${isLightPageBg ? '#555555' : '#aaaaaa'} !important;
        }

        /* ── Specs section always has a white background ── */
        /* So ALWAYS use dark text here, regardless of product theme */
        .cfg-specs-section,
        .cfg-page.is-configured .cfg-specs-section {
          background: #ffffff !important;
          color: #1a1a1a !important;
        }
        .cfg-specs-section .cfg-specs-title,
        .cfg-specs-section .cfg-spec-label,
        .cfg-specs-section .cfg-spec-value,
        .cfg-specs-section .cfg-spec-group-name,
        .cfg-specs-section .cfg-spec-trigger,
        .cfg-page.is-configured .cfg-specs-section .cfg-specs-title,
        .cfg-page.is-configured .cfg-specs-section .cfg-spec-label,
        .cfg-page.is-configured .cfg-specs-section .cfg-spec-value,
        .cfg-page.is-configured .cfg-specs-section .cfg-spec-group-name,
        .cfg-page.is-configured .cfg-specs-section .cfg-spec-trigger {
          color: #1a1a1a !important;
        }
        .cfg-page.is-configured .cfg-spec-row {
          border-bottom-color: #e5e5e5;
        }

        /* ── YOUR CHOICES SECTION ── */
        .cfg-choices-section {
          padding: 120px 8%;
          background: #fafaf9;
          border-top: 1px solid #eee;
        }
        .cfg-choices-grid {
          display: grid;
          grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
          gap: 60px;
          margin-top: 60px;
        }
        .cfg-choice-card {
          text-align: center;
          transition: transform 0.4s ease;
        }
        .cfg-choice-card:hover { transform: translateY(-10px); }
        .cfg-choice-img-wrap {
          background: #fff;
          border-radius: 20px;
          padding: 40px;
          margin-bottom: 30px;
          box-shadow: 0 15px 40px rgba(0,0,0,0.04);
          display: flex;
          align-items: center;
          justify-content: center;
          height: 320px;
        }
        .cfg-choice-img {
          max-width: 100%;
          max-height: 100%;
          object-fit: contain;
          filter: drop-shadow(0 20px 40px rgba(0,0,0,0.1));
        }
        .cfg-choice-label {
          font-size: 0.75rem;
          font-weight: 700;
          letter-spacing: 0.25em;
          text-transform: uppercase;
          color: ${product?.accentColor || '#c4a35a'};
          margin-bottom: 15px;
          display: block;
        }
        .cfg-choice-name {
          font-family: 'Avenir', 'Neue Haas Grotesk Display Pro', 'Inter', sans-serif;
          font-size: 1.8rem;
          margin-bottom: 20px;
          color: #111111;
        }
        .cfg-choice-desc {
          font-size: 0.95rem;
          line-height: 1.7;
          color: #444444;
          max-width: 280px;
          margin: 0 auto;
        }

        /* ── TOP RIGHT CTA (Navbar-like) ── */
        .cfg-top-right-cta {
          position: fixed;
          top: 90px;
          right: 40px;
          z-index: 2000;
          transition: transform 0.4s cubic-bezier(0.23, 1, 0.32, 1), opacity 0.4s;
        }
        .cfg-top-right-cta.hidden {
          transform: translateY(-100px);
          opacity: 0;
          pointer-events: none;
        }
        .cfg-cta-pill {
          display: inline-block;
          padding: 8px 16px;
          background: #1a1a1a;
          color: #fff;
          text-decoration: none;
          font-weight: 700;
          font-size: 10px;
          letter-spacing: 0.15em;
          text-transform: uppercase;
          border-radius: 999px;
          transition: all 0.4s cubic-bezier(0.23, 1, 0.32, 1);
          box-shadow: 0 4px 15px rgba(0,0,0,0.1);
          border: 1px solid #1a1a1a;
          pointer-events: auto;
        }
        .cfg-cta-pill:hover, .cfg-cta-pill:active {
          background: rgba(255, 255, 255, 0.1) !important;
          color: #000000 !important;
          backdrop-filter: blur(10px);
          -webkit-backdrop-filter: blur(10px);
          border-color: rgba(255, 255, 255, 0.2);
          transform: translateY(-2px);
          box-shadow: 0 8px 25px rgba(0, 0, 0, 0.2);
        }

        .cfg-hero-cta-btn {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          padding: 10px 24px;
          background: #111111;
          color: #ffffff;
          text-decoration: none;
          font-weight: 700;
          font-size: 11px;
          letter-spacing: 0.12em;
          text-transform: uppercase;
          border-radius: 999px;
          transition: all 0.3s cubic-bezier(0.23, 1, 0.32, 1);
          box-shadow: 0 4px 15px rgba(0, 0, 0, 0.15);
          border: 1px solid #111111;
          cursor: pointer;
        }
        .cfg-hero-cta-btn:hover {
          background: #333333;
          color: #ffffff;
          transform: translateY(-2px);
          box-shadow: 0 6px 20px rgba(0, 0, 0, 0.25);
        }

        .cfg-book-btn {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 6px;
          min-width: 90px !important;
          padding: 4px 12px !important;
          height: 28px !important;
          background: #1a1a1a;
          color: #fff;
          border: 1px solid #1a1a1a;
          border-radius: 999px;
          font-size: 8px !important;
          font-weight: 700;
          letter-spacing: 0.1em;
          text-transform: uppercase;
          cursor: pointer;
          transition: all 0.4s cubic-bezier(0.23, 1, 0.32, 1);
          box-shadow: 0 4px 12px rgba(0,0,0,0.08);
          white-space: nowrap;
          box-sizing: border-box;
        }
        .cfg-book-btn:hover, .cfg-book-btn:active {
          background: rgba(255, 255, 255, 0.1) !important;
          color: #000000 !important;
          backdrop-filter: blur(10px);
          -webkit-backdrop-filter: blur(10px);
          border-color: rgba(255, 255, 255, 0.2);
          transform: translateY(-2px);
          box-shadow: 0 8px 25px rgba(0, 0, 0, 0.2);
        }
        
        .btn-added {
          background: #000000 !important;
          color: #ffffff !important;
          animation: popBtn 0.4s cubic-bezier(0.175, 0.885, 0.32, 1.275);
          pointer-events: none;
        }
        @keyframes popBtn {
          0% { transform: scale(1); }
          50% { transform: scale(1.1); }
          100% { transform: scale(1); }
        }

        .top-actions { 
          position: fixed; 
          top: 100px; 
          right: 30px; 
          display: flex; 
          align-items: center; 
          gap: 15px; 
          z-index: 999; 
        }
        .close-btn { 
          display: flex; 
          align-items: center; 
          justify-content: center; 
          color: #1a1a1a; 
          cursor: pointer; 
          width: 40px;
          height: 40px;
          border-radius: 50%;
          background: rgba(255,255,255,0.2);
          backdrop-filter: blur(8px);
          border: none;
          transition: all 0.3s;
        }
        .close-btn:hover {
          transform: scale(1.1);
          background: rgba(255,255,255,0.4);
        }

        /* ═══ NEW PREMIUM HERO ═══ */
        .cfg-hero {
          min-height: 100vh;
          background: radial-gradient(circle at center, #ffffff 0%, #e8edf3 100%);
          display: flex;
          align-items: center; /* Vertically center to prevent cutting by navbar */
          justify-content: center;
          position: relative;
          padding: 80px 0;
          overflow: hidden;
        }
        
        .cfg-hero-aura {
          position: absolute;
          inset: 0;
          background: radial-gradient(circle at center, rgba(255,255,255,0.4) 0%, transparent 70%);
          z-index: 2;
          pointer-events: none;
        }

        .cfg-hero-bg {
          display: none;
        }

        .cfg-hero-main-visual {
          position: relative;
          z-index: 10;
          width: 100%;
          max-width: 100%;
          display: flex;
          align-items: center;
          justify-content: center;
          transition: all 0.8s cubic-bezier(0.23, 1, 0.32, 1);
          margin-top: 40px; /* Add some margin to push it further down if needed, but centering should be enough */
          height: 65vh; 
        }

        .cfg-hero-visual-box {
          position: relative;
          width: 100%;
          height: 100%;
          border-radius: 4px;
          display: flex;
          align-items: center;
          justify-content: center;
          overflow: visible;
          box-shadow: 0 40px 100px rgba(0,0,0,0.03);
        }

        .cfg-hero-carousel-wrap {
          position: relative;
          width: 100%;
          height: 100%;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          overflow: visible;
        }

        .cfg-hero-swiper {
          width: 100%;
          height: 100%;
          flex: 1;
          min-height: 0;
          overflow: visible !important;
          padding: 10px 0;
        }

        .cfg-hero-swiper .swiper-wrapper {
          display: flex;
          align-items: center;
        }

        .cfg-hero-slide {
          display: flex;
          align-items: center;
          justify-content: center;
          height: 100%;
          box-sizing: border-box;
        }

        .cfg-hero-slide-inner {
          width: 100%;
          height: 100%;
          display: flex;
          align-items: center;
          justify-content: center;
          cursor: pointer;
          transition: transform 0.55s cubic-bezier(0.23, 1, 0.32, 1), opacity 0.55s ease, filter 0.55s ease;
          user-select: none;
          -webkit-user-select: none;
          touch-action: pan-y;
        }

        .cfg-hero-slide-inner.is-center {
          opacity: 1;
          transform: scale(1.06);
          filter: drop-shadow(0 30px 60px rgba(0,0,0,0.14));
          cursor: pointer;
        }

        .cfg-hero-slide-inner.is-side {
          opacity: 0.35;
          transform: scale(0.82);
          filter: drop-shadow(0 15px 30px rgba(0,0,0,0.06));
        }

        .cfg-hero-slide-inner.is-side:hover {
          opacity: 0.65;
          transform: scale(0.87);
        }

        .cfg-hero-slide-inner .cfg-hero-product-img {
          pointer-events: none;
        }

        .cfg-hero-dots {
          display: flex;
          justify-content: center;
          align-items: center;
          gap: 7px;
          margin-top: 12px;
          z-index: 15;
          position: relative;
        }

        .cfg-hero-dot {
          width: 6px;
          height: 6px;
          border-radius: 50%;
          background: rgba(0, 0, 0, 0.22);
          transition: all 0.35s ease;
          cursor: pointer;
        }

        .cfg-hero-dot.active {
          width: 22px;
          border-radius: 999px;
          background: #111111;
        }

        .cfg-page.is-configured .cfg-hero-dot {
          background: rgba(255, 255, 255, 0.28);
        }

        .cfg-page.is-configured .cfg-hero-dot.active {
          background: #ffffff;
        }

        /* ── SIDE ANGLE THUMBNAILS BAR (Final add to cart & hero angle preview) ── */
        .side-thumbnails-bar {
          position: absolute;
          right: 28px;
          top: 50%;
          transform: translateY(-50%);
          display: flex;
          flex-direction: column;
          gap: 12px;
          z-index: 45;
          pointer-events: auto;
        }
        .side-thumb-item {
          width: 50px;
          height: 50px;
          border-radius: 50%;
          background: #121212;
          border: 1px solid rgba(255,255,255,0.2);
          padding: 6px;
          cursor: pointer;
          transition: all 0.25s ease;
          display: flex;
          align-items: center;
          justify-content: center;
          box-shadow: 0 4px 12px rgba(0,0,0,0.3);
          overflow: hidden;
          box-sizing: border-box;
        }
        .side-thumb-item:hover {
          transform: scale(1.08);
          border-color: rgba(255,255,255,0.5);
        }
        .side-thumb-item.active {
          border: 2px solid #008767;
          box-shadow: 0 0 14px rgba(0, 135, 103, 0.5);
          transform: scale(1.06);
        }
        .side-thumb-item img {
          width: 100%;
          height: 100%;
          object-fit: contain;
          border-radius: 50%;
        }

        .cfg-hero-product-img {
          width: 100%;
          height: auto;
          max-height: 80vh;
          transform: scale(1.08);
          object-fit: contain;
          z-index: 12;
          filter: drop-shadow(0 30px 60px rgba(0,0,0,0.12));
          transition: transform 0.6s cubic-bezier(0.23, 1, 0.32, 1);
        }

        .cfg-hero-product-img:hover {
          transform: scale(1.1);
        }

        .cfg-hero-image-hidden {
          display: none;
        }

        /* Bottom Left Details */
        .cfg-details-box {
          position: absolute;
          bottom: 60px;
          left: 40px;
          right: 30px;
          z-index: 100;
          display: flex;
          justify-content: space-between;
          align-items: flex-end;
          pointer-events: none;
        }
        .cfg-details-left, .cfg-details-right {
          pointer-events: auto;
        }
        .cfg-details-right {
          display: flex;
          align-items: center;
          margin-bottom: 0px; 
        }
        .cfg-details-title {
          font-family: 'Inter', sans-serif;
          font-size: clamp(1.8rem, 3.5vw, 2.4rem);
          font-weight: 700;
          color: inherit;
          letter-spacing: -0.02em;
        }
        .cfg-details-specs {
          font-size: 1rem;
          color: inherit;
          margin-bottom: 2px;
          font-weight: 300;
          text-align: justify;
          opacity: 0.75;
        }
        .cfg-details-ref {
          font-size: 1rem;
          color: inherit;
          font-weight: 300;
        }
        .cfg-hero-price {
          font-size: 1.5rem;
          font-weight: 600;
          color: inherit;
        }
        .cfg-details-price {
          font-size: 1.25rem;
          font-weight: 600;
          color: inherit;
          display: flex;
          align-items: center;
          gap: 10px;
        }
        .cfg-info-icon {
          width: 16px;
          height: 16px;
          border: 1px solid #1a1a1a;
          border-radius: 50%;
          display: flex;
          align-items: center;
          justify-content: center;
          font-size: 10px;
          font-weight: 700;
          color: #1a1a1a !important;
          flex-shrink: 0;
          line-height: 1;
          text-transform: lowercase;
        }

        /* Add to Cart Button */
        .cfg-add-cart-btn {
          width: 56px;
          height: 56px;
          border-radius: 50%;
          background: transparent;
          color: inherit;
          display: flex;
          align-items: center;
          justify-content: center;
          cursor: pointer;
          transition: all 0.4s cubic-bezier(0.23, 1, 0.32, 1);
          border: none;
        }
        .cfg-add-cart-btn:hover, .cfg-add-cart-btn:active {
          background: #ffffff !important;
          color: #000000 !important;
          transform: scale(1.1);
          border: 1px solid #ffffff;
        }
        .cfg-add-cart-btn svg {
          width: 24px;
          height: 24px;
        }

        .cfg-variations-btn {
          position: absolute;
          right: 20px;
          bottom: 20px;
          z-index: 100;
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 8px;
          cursor: pointer;
          transition: all 0.4s cubic-bezier(0.23, 1, 0.32, 1);
        }
        .cfg-variations-btn:hover {
            transform: translateY(-5px);
        }
        .cfg-var-thumb {
          width: 80px;
          height: 80px;
          border-radius: 50%;
          background: #fff;
          border: 1px solid #f0f0f0;
          padding: 10px;
          box-shadow: 0 10px 30px rgba(0,0,0,0.08);
          display: flex;
          align-items: center;
          justify-content: center;
          transition: all 0.4s cubic-bezier(0.23, 1, 0.32, 1);
        }
        .cfg-var-thumb:hover {
          box-shadow: 0 15px 40px rgba(0,0,0,0.12);
        }
        .cfg-var-thumb img { width: 85%; height: 85%; object-fit: contain; }
        .cfg-var-label {
          font-size: 10px;
          font-weight: 700;
          color: #1a1a1a;
          text-transform: none;
          letter-spacing: 0.02em;
        }

        /* Far Right Vertical Nav */
        .cfg-vert-nav {
          position: absolute;
          right: 15px;
          top: 50%;
          transform: translateY(-50%);
          z-index: 100;
          display: flex;
          flex-direction: column;
          gap: 12px;
        }
        .cfg-nav-dash {
          width: 3px;
          height: 16px;
          background: #ddd;
          transition: all 0.4s cubic-bezier(0.23, 1, 0.32, 1);
          cursor: pointer;
        }
        .cfg-nav-dash:hover { background: #bbb; }
        .cfg-nav-dash.active {
          height: 32px;
          background: #666;
        }

        /* ═══ PAGE VERTICAL PAGINATION ═══ */
        .cfg-page-pagination {
          position: fixed;
          right: 35px;
          top: 50%;
          transform: translateY(-50%);
          z-index: 2000;
          display: flex;
          flex-direction: column;
          gap: 12px;
          align-items: center;
        }
        .cfg-pagination-bar {
          width: 4px;
          height: 40px;
          background: #d1d5db;
          border-radius: 2px;
          transition: all 0.6s cubic-bezier(0.23, 1, 0.32, 1);
          cursor: pointer;
          position: relative;
        }
        .cfg-pagination-bar:hover {
          background: #bbb;
        }
        .cfg-pagination-bar.active {
          height: 100px;
          background: #1a1a1a;
        }
        /* Mobile adjustment */
        @media (max-width: 768px) {
          .cfg-page-pagination {
            right: 8px;
            gap: 8px;
          }
          .cfg-pagination-bar {
            width: 3px;
            height: 25px;
          }
          .cfg-pagination-bar.active {
            height: 60px;
          }
          .cfg-hero {
            display: flex;
            flex-direction: column;
            justify-content: space-between;
            align-items: center;
            min-height: 100vh;
            padding: calc(var(--header-h, 70px) + 15px) 0 25px;
            box-sizing: border-box;
          }
          .cfg-hero-main-visual {
            position: relative;
            transform: none;
            margin: 10px 0 10px;
            flex: 1;
            display: flex;
            align-items: center;
            justify-content: center;
            width: 100%;
            height: 44vh;
          }
          .cfg-hero-product-img {
            width: 100%;
            height: 36vh;
            max-height: 38vh;
            object-fit: contain;
            transform: scale(1);
          }
          .cfg-hero-slide-inner.is-center {
            transform: scale(1.02);
          }
          .cfg-hero-slide-inner.is-side {
            opacity: 0.32;
            transform: scale(0.78);
          }
          .side-thumbnails-bar {
            right: 22px;
            top: 44%;
            transform: translateY(-50%);
            gap: 10px;
            z-index: 45;
            pointer-events: auto;
          }
          .side-thumb-item {
            width: 42px;
            height: 42px;
            padding: 4px;
          }
          .cfg-details-box {
            position: relative;
            bottom: auto;
            left: auto;
            right: auto;
            width: 100%;
            padding: 0 20px;
            flex-direction: column;
            align-items: flex-start;
            gap: 12px;
            z-index: 20;
          }
          .cfg-details-title {
            font-size: 1.8rem;
          }
          .cfg-hero-subtitle {
            font-size: 0.95rem;
            text-align: left;
          }
          .cfg-details-specs, .cfg-details-ref {
            font-size: 0.9rem;
          }
          .cfg-details-left {
            width: 100%;
          }
          .cfg-price-add-row {
            width: 100%;
          }
          .cfg-actions-group {
            width: 100%;
            justify-content: space-between;
          }
          .top-actions {
            top: calc(var(--header-h, 70px) + 14px);
            right: 16px;
            z-index: 1200;
          }
          .cfg-top-right-cta {
            top: calc(var(--header-h, 70px) + 15px);
            right: 20px;
          }
          .cfg-variations-btn {
            bottom: auto;
            top: 120px;
            right: 15px;
          }
        }

        /* ── TOP SWIPER ── */
        .cfg-top-swiper {
          width: 100%;
          max-width: 1200px;
          margin: 0 auto;
          position: relative;
          z-index: 10;
        }
        .cfg-top-swiper .swiper-button-next,
        .cfg-top-swiper .swiper-button-prev {
          color: #1a1a1a;
          background: rgba(255,255,255,0.5);
          width: 44px;
          height: 44px;
          border-radius: 50%;
          backdrop-filter: blur(10px);
        }

        /* ── DESCRIPTION SECTION ── */
        .cfg-desc-section {
          padding: 40px 0;
          max-width: 100%;
          margin: 0 auto;
          display: flex;
          flex-direction: column;
          gap: 20px;
          background: #000;
          position: relative;
          overflow: hidden;
        }
        .cfg-mist-layer {
          position: absolute;
          inset: 0;
          pointer-events: none;
          z-index: 1;
        }
        .cfg-desc-content {
          padding: 0 40px;
          width: 100%;
          text-align: left;
          box-sizing: border-box;
        }
        .cfg-desc-text {
          text-align: left;
          line-height: 1.8;
          font-size: 1rem;
        }
        .cfg-desc-heading {
          margin: 5px 0 15px;
          font-size: 1.5rem;
          text-align: left;
        }
        .cfg-desc-img-wrap {
          width: 100vw;
          margin: 20px 0 0;
          padding: 0;
          position: relative;
          left: 50%;
          right: 50%;
          margin-left: -50vw;
          margin-right: -50vw;
        }
        .cfg-desc-img {
          width: 100%;
          max-width: 100%;
          height: auto;
          display: block;
          filter: none;
        }
        
        .cfg-see-variants {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          font-size: 0.7rem;
          text-transform: uppercase;
          letter-spacing: 0.1em;
          color: #999;
          cursor: pointer;
          // margin-top: 10px;
          transition: color 0.3s;
        }
        .cfg-see-variants:hover {
          color: #ffffff;
        }
        .cfg-see-variants svg {
          width: 14px;
          height: 14px;
        }
        
        .cfg-price-add-row {
          display: flex;
          flex-direction: column;
          align-items: flex-start;
          gap: 20px;
          margin-top: 10px;
        }
        .cfg-actions-group {
          display: flex;
          align-items: center;
          gap: 16px;
        }
        .cfg-fav-inline {
          display: flex;
          align-items: center;
          justify-content: center;
          cursor: pointer;
          color: inherit;
          transition: all 0.3s ease;
          width: 40px;
          height: 40px;
          border-radius: 50%;
          background: transparent;
          border: 1.5px solid transparent;
          box-sizing: border-box;
        }
        .cfg-fav-inline:hover {
          transform: scale(1.1);
        }
        .cfg-fav-inline.active {
          background: transparent;
          color: inherit;
        }
        .cfg-fav-inline.active:hover {
          transform: scale(1.1);
        }
        .cfg-fav-inline svg {
          width: 20px;
          height: 20px;
          transition: transform 0.3s ease;
        }
        .cfg-fav-inline:active svg { transform: scale(0.9); }
        .cfg-add-now-btn {
          background: #1a1a1a;
          color: #fff;
          border: none;
          padding: 6px 14px !important;
          border-radius: 999px;
          font-size: 9px !important;
          font-weight: 700;
          letter-spacing: 0.12em;
          text-transform: uppercase;
          cursor: pointer;
          transition: all 0.4s;
          min-width: 105px !important;
          height: 32px !important;
          width: auto;
          white-space: nowrap;
          text-align: center;
          display: inline-flex;
          justify-content: center;
          align-items: center;
          box-sizing: border-box;
        }
        .cfg-add-now-btn:hover {
          background: #333;
          transform: translateY(-2px);
        }

        /* ═══ VIDEO SECTION ═══ */
        .cfg-video-section {
          padding: 40px 8% 100px;
        }
        .cfg-video-wrap {
          max-width: 1000px;
          margin: 0 auto;
          border-radius: 20px;
          overflow: hidden;
          box-shadow: 0 30px 60px rgba(0,0,0,0.1);
          aspect-ratio: 16/9;
        }

        /* ═══ SWIPER CAROUSEL ═══ */
        .cfg-swiper-section {
          padding: 80px 0;
          background: ${product.bgColor};
        }
        .cfg-swiper-title {
          text-align: center;
          font-family: 'Avenir', 'Neue Haas Grotesk Display Pro', 'Inter', sans-serif;
          font-size: clamp(2rem, 4vw, 3rem);
          font-weight: 400;
          margin-bottom: 50px;
        }
        .cfg-swiper-container {
          max-width: 1200px;
          margin: 0 auto;
          padding: 0 20px;
        }
        .cfg-swiper-container .swiper-slide {
          width: 420px;
          height: 415px;
          transition: transform 0.4s ease, opacity 0.4s ease;
          opacity: 0.4;
          transform: scale(0.7);
        }
        .cfg-swiper-container .swiper-slide-active {
          opacity: 1;
          transform: scale(1);
          z-index: 10;
        }
        .cfg-slide-img {
          width: 100%;
          height: 100%;
          object-fit: cover;
          box-shadow: 0 20px 50px rgba(0,0,0,0.1);
          background: #fff;
        }
        .cfg-swiper-container .swiper-pagination {
          position: relative;
          margin-top: 50px;
          bottom: 0 !important;
        }
        .cfg-swiper-container .swiper-pagination-bullet {
          width: 50px;
          height: 4px;
          border-radius: 4px;
          background: #ccc;
          opacity: 0.5;
          margin: 0 6px !important;
          transition: all 0.4s ease;
        }
        .cfg-swiper-container .swiper-pagination-bullet-active {
          width: 80px;
          opacity: 1;
          background: ${product.accentColor};
        }

        /* ═══ HERITAGE / FINAL TEXT ═══ */
        .cfg-heritage-section {
          padding: 100px 0;
          width: 100%;
          max-width: 100%;
          margin: 0;
          display: flex;
          flex-direction: column;
          gap: 60px;
          align-items: center;
          background: #000000;
        }
        .cfg-heritage-left {
          width: 100%;
          padding: 0 40px;
          box-sizing: border-box;
        }
        .cfg-heritage-right {
          display: flex;
          flex-direction: column;
          width: 100%;
          align-items: center;
        }
        .cfg-sold-stats {
          background: #000000;
          color: #ffffff;
          padding: 50px 60px;
          border-radius: 24px;
          text-align: left;
          cursor: pointer;
          transition: transform 0.5s cubic-bezier(0.23, 1, 0.32, 1), box-shadow 0.5s;
          box-shadow: 0 20px 50px rgba(0,0,0,0.5);
          position: relative;
          overflow: hidden;
          width: 100%;
          max-width: 520px;
          border: none;
          z-index: 1;
        }
        .cfg-sold-stats .cfg-info-icon {
          border-color: #ffffff;
          color: #ffffff !important;
        }
        /* ── Animated rotating gradient border ── */
        .cfg-sold-stats::before {
          content: '';
          position: absolute;
          inset: -2px;
          border-radius: 26px;
          background: conic-gradient(
            from var(--border-angle, 0deg),
            ${product.accentColor},
            rgba(196,163,90,0.15),
            ${product.accentColor}44,
            rgba(255,255,255,0.3),
            ${product.accentColor}
          );
          z-index: -2;
          animation: borderSpin 4s linear infinite;
        }
        /* ── Inner fill to "cut out" the border ── */
        .cfg-sold-stats::after {
          content: '';
          position: absolute;
          inset: 2px;
          border-radius: 22px;
          background: #000000;
          z-index: -1;
        }
        @property --border-angle {
          syntax: '<angle>';
          initial-value: 0deg;
          inherits: false;
        }
        @keyframes borderSpin {
          to { --border-angle: 360deg; }
        }
        /* ── Shimmer light sweep ── */
        .cfg-sold-stats .shimmer-sweep {
          position: absolute;
          top: 0;
          left: -100%;
          width: 60%;
          height: 100%;
          animation: shimmerSweep 3.5s ease-in-out infinite;
          z-index: 3;
          pointer-events: none;
        }
        @keyframes shimmerSweep {
          0%   { left: -100%; }
          50%  { left: 150%; }
          100% { left: 150%; }
        }
        .cfg-sold-stats > * {
          position: relative;
          z-index: 4;
        }
        .cfg-sold-stats:hover {
          transform: translateY(-10px) scale(1.02);
          box-shadow: 0 35px 70px rgba(0,0,0,0.3), 0 0 30px ${product.accentColor}44;
        }
        .stats-numbers {
          display: flex;
          justify-content: center;
          align-items: center;
          font-family: 'Avenir', 'Neue Haas Grotesk Display Pro', 'Inter', sans-serif;
          font-size: 4rem;
          margin-bottom: 16px;
          color: ${product.accentColor};
          line-height: 1;
          animation: softPulse 3s ease-in-out infinite;
        }
        @keyframes softPulse {
          0%, 100% { opacity: 1; }
          50% { opacity: 0.75; }
        }
        .stats-label {
          font-size: 0.9rem;
          letter-spacing: 0.25em;
          text-transform: uppercase;
          color: #ffffff;
          font-weight: 600;
          margin-bottom: 5px;
          display: block;
        }
        .stats-description {
          font-size: 1rem;
          line-height: 1.6;
          color: #666;
          font-weight: 300;
          margin: 0;
        }
        .cfg-heritage-eyebrow {
          font-size: 0.85rem;
          font-weight: 700;
          letter-spacing: 0.3em;
          text-transform: uppercase;
          color: ${product.accentColor};
          display: block;
          margin-bottom: 20px;
        }
        .cfg-heritage-heading {
          font-family: 'Avenir', 'Neue Haas Grotesk Display Pro', 'Inter', sans-serif;
          font-size: clamp(2rem, 4vw, 3rem);
          font-weight: 400;
          margin: 0 0 30px;
          line-height: 1.2;
          color: #ffffff;
        }
        .cfg-heritage-text {
          font-size: 1.15rem;
          line-height: 1.9;
          color: #cccccc;
          font-weight: 300;
          text-align: left;
        }

        /* ═══════════ LIGHT GLASSMORPHISM MODAL STYLES ═══════════ */
        .cfg-modal-overlay {
          position: fixed;
          inset: 0;
          background: rgba(255, 255, 255, 0.4);
          backdrop-filter: blur(12px);
          -webkit-backdrop-filter: blur(12px);
          z-index: 9999;
          display: flex;
          align-items: center;
          justify-content: center;
          opacity: 0;
          visibility: hidden;
          transition: all 0.4s cubic-bezier(0.23, 1, 0.32, 1);
        }
        .cfg-modal-overlay.show {
          opacity: 1;
          visibility: visible;
        }
        .cfg-modal-box {
          width: 950px;
          max-width: 95vw;
          min-height: 600px;
          height: 85vh;
          max-height: 850px;
          margin: auto;
          position: relative;
          overflow: hidden;
          border-radius: 32px;
          background: linear-gradient(135deg, rgba(255, 255, 255, 0.45) 0%, rgba(255, 255, 255, 0.15) 100%);
          backdrop-filter: blur(60px);
          -webkit-backdrop-filter: blur(60px);
          border: 1px solid rgba(255, 255, 255, 0.7);
          border-bottom: 1px solid rgba(255, 255, 255, 0.3);
          border-right: 1px solid rgba(255, 255, 255, 0.3);
          box-shadow: 0 30px 80px rgba(0,0,0,0.1), inset 0 1px 0 rgba(255,255,255,0.8);
          display: flex;
          flex-direction: column;
          transform: translateY(20px) scale(0.98);
          transition: all 0.5s cubic-bezier(0.23, 1, 0.32, 1);
        }

        .cfg-modal-box::before {
          content: '';
          position: absolute;
          top: -30%;
          left: -10%;
          width: 70%;
          height: 70%;
          background: radial-gradient(circle, rgba(196,163,90,0.2) 0%, transparent 60%);
          border-radius: 50%;
          z-index: 0;
          pointer-events: none;
        }

        .cfg-modal-box::after {
          content: '';
          position: absolute;
          bottom: -20%;
          right: -10%;
          width: 80%;
          height: 80%;
          background: radial-gradient(circle, rgba(16,185,129,0.15) 0%, transparent 60%);
          border-radius: 50%;
          z-index: 0;
          pointer-events: none;
        }

        .cfg-modal-overlay.show .cfg-modal-box {
          transform: translateY(0) scale(1);
        }

        .cfg-modal-header {
          padding: 36px 40px;
          border-bottom: 1px solid rgba(0,0,0,0.06);
          display: flex;
          justify-content: space-between;
          align-items: center;
          position: relative;
          z-index: 1;
        }

        .cfg-modal-header::after {
          content: '';
          position: absolute;
          bottom: 0;
          left: 0;
          width: 100%;
          height: 1px;
          background: linear-gradient(90deg, transparent, rgba(0,0,0,0.03), transparent);
        }

        .cfg-modal-title {
          font-family: 'Inter', sans-serif;
          font-size: 26px;
          font-weight: 600;
          letter-spacing: -0.02em;
          color: #1a1a1a;
          margin: 0;
        }

        .cfg-modal-close {
          background: rgba(0,0,0,0.04);
          border: 1px solid rgba(0,0,0,0.05);
          width: 44px;
          height: 44px;
          border-radius: 50%;
          font-size: 20px;
          cursor: pointer;
          color: #1a1a1a;
          transition: all 0.3s ease;
          display: flex;
          align-items: center;
          justify-content: center;
        }
        .cfg-modal-close:hover {
          background: rgba(0,0,0,0.08);
          transform: rotate(90deg);
        }

        .cfg-modal-content {
          flex: 1;
          overflow-y: scroll;
          padding: 0;
          overscroll-behavior: contain;
          min-height: 0;
          -webkit-overflow-scrolling: touch;
          position: relative;
          z-index: 1;
        }
        .cfg-modal-content::-webkit-scrollbar {
          width: 8px;
        }
        .cfg-modal-content::-webkit-scrollbar-track {
          background: transparent;
        }
        .cfg-modal-content::-webkit-scrollbar-thumb {
          background-color: rgba(0,0,0,0.15);
          border-radius: 4px;
        }
        .cfg-modal-content::-webkit-scrollbar-thumb:hover {
          background-color: rgba(0,0,0,0.25);
        }

        .cfg-combo-item {
          width: 90%;
          height: 120px;
          border-radius: 24px;
          background: rgba(255,255,255,0.6);
          border: 1px solid rgba(255,255,255,0.8);
          backdrop-filter: blur(20px);
          -webkit-backdrop-filter: blur(20px);
          box-shadow: 0 10px 30px rgba(0,0,0,0.03), inset 0 2px 4px rgba(255,255,255,0.5);
          margin: 20px auto;
          display: flex;
          align-items: center;
          gap: 18px;
          padding: 0 30px;
          position: relative;
          cursor: pointer;
          transition: all 0.4s cubic-bezier(0.23, 1, 0.32, 1);
          overflow: hidden;
        }

        .cfg-combo-item:hover {
          transform: translateY(-4px) scale(1.01);
          background: rgba(255,255,255,0.9);
          box-shadow: 0 20px 40px rgba(0,0,0,0.06), inset 0 2px 4px rgba(255,255,255,0.8);
        }

        .cfg-combo-img-wrap {
          width: 80px;
          height: 80px;
          background: rgba(255,255,255,0.9);
          border: 1px solid rgba(0,0,0,0.04);
          border-radius: 50%;
          display: flex;
          align-items: center;
          justify-content: center;
          flex-shrink: 0;
          position: relative;
          z-index: 1;
          box-shadow: 0 4px 10px rgba(0,0,0,0.02);
        }

        .cfg-combo-img-wrap img {
          width: 100%;
          height: 100%;
          object-fit: contain;
          transform: scale(1.2);
        }

        .cfg-combo-details {
          flex: 1;
          display: flex;
          flex-direction: column;
          gap: 6px;
          position: relative;
          z-index: 1;
        }

        .cfg-combo-name {
          font-family: 'Inter', sans-serif;
          font-size: 20px;
          font-weight: 600;
          color: #1a1a1a;
          line-height: 1.1;
          margin: 0;
        }

        .cfg-combo-status {
          font-family: 'Inter', sans-serif;
          font-size: 13px;
          font-weight: 500;
          color: #666;
          letter-spacing: 0.02em;
        }

        .cfg-combo-chevron {
          font-size: 32px;
          color: #a0a0a0;
          transition: all 0.4s cubic-bezier(0.23, 1, 0.32, 1);
          position: relative;
          z-index: 1;
          display: flex;
          align-items: center;
          justify-content: center;
        }

        .cfg-combo-item:hover .cfg-combo-chevron {
          transform: translateX(6px);
          color: #1a1a1a;
        }

        @media (max-width: 600px) {
          .cfg-modal-box {
            width: 95%;
          }
          .cfg-combo-item {
            width: 85%;
            max-width: 320px;
            height: auto;
            min-height: unset;
            flex-direction: column;
            justify-content: center;
            padding: 30px 20px;
            text-align: center;
            gap: 16px;
            margin: 20px auto;
          }
          .cfg-combo-chevron {
            transform: rotate(90deg);
            margin-top: 10px;
          }
          .cfg-combo-item:hover .cfg-combo-chevron {
            transform: rotate(90deg) translateY(6px);
          }
        }

        /* ═══ DESKTOP TEXT JUSTIFY ═══ */
        @media (min-width: 901px) {
          .cfg-desc-text {
            text-align: justify;
          }
          .cfg-heritage-text {
            text-align: justify;
          }
        }

        /* ═══ RESPONSIVE FIXES ═══ */
        @media (max-width: 900px) {
          .cfg-desc-section {
            padding: 60px 0;
          }
          .cfg-desc-text {
            text-align: justify;
            hyphens: auto;
            -webkit-hyphens: auto;
          }
          .cfg-heritage-text {
            text-align: justify;
            hyphens: auto;
            -webkit-hyphens: auto;
          }
          .cfg-desc-img-wrap {
            width: 100vw;
            margin-top: 30px;
          }
          .cfg-desc-img {
            width: 100% !important;
            max-width: 100% !important;
          }
          .cfg-heritage-section {
            grid-template-columns: 1fr;
            gap: 40px;
          }
          .cfg-heritage-right {
            justify-content: flex-start;
          }
        }

        /* GLOBAL: Organic Layered "Aura" Gradients (No 50-50 Split) */
        .section-soft-green .cfg-swiper-section {
          background: 
            radial-gradient(circle at 20% 30%, rgba(16, 185, 129, 0.15) 0%, transparent 60%),
            radial-gradient(circle at 80% 70%, rgba(6, 78, 59, 0.2) 0%, transparent 60%),
            #010e0a;
          color: #fff;
        }
        .section-soft-green .cfg-swiper-title { color: #fff; }

        .section-mist-blue .cfg-swiper-section {
          background: 
            radial-gradient(circle at 20% 30%, rgba(59, 130, 246, 0.15) 0%, transparent 60%),
            radial-gradient(circle at 80% 70%, rgba(30, 58, 138, 0.2) 0%, transparent 60%),
            #020617;
          color: #fff;
        }
        .section-mist-blue .cfg-swiper-title { color: #fff; }

        .section-champagne .cfg-swiper-section {
          background: 
            radial-gradient(circle at 20% 30%, rgba(217, 119, 6, 0.15) 0%, transparent 60%),
            radial-gradient(circle at 80% 70%, rgba(69, 26, 3, 0.2) 0%, transparent 60%),
            #0c0501;
          color: #fff;
        }
        .section-champagne .cfg-swiper-title { color: #fff; }

        .section-pearl-silver .cfg-swiper-section {
          background: 
            radial-gradient(circle at 20% 30%, rgba(148, 163, 184, 0.15) 0%, transparent 60%),
            radial-gradient(circle at 80% 70%, rgba(15, 23, 42, 0.2) 0%, transparent 60%),
            #030712;
          color: #fff;
        }
        .section-pearl-silver .cfg-swiper-title { color: #fff; }

        .section-rose-burgundy .cfg-swiper-section {
          background: 
            radial-gradient(circle at 20% 30%, rgba(239, 68, 68, 0.12) 0%, transparent 60%),
            radial-gradient(circle at 80% 70%, rgba(69, 10, 10, 0.2) 0%, transparent 60%),
            #0f0202;
          color: #fff;
        }
        .section-rose-burgundy .cfg-swiper-title { color: #fff; }
        
        .cfg-book-btn {
          background: #1a1a1a;
          color: #fff;
          padding: 12px 24px;
          border-radius: 999px;
          font-size: 11px;
          font-weight: 700;
          letter-spacing: 0.2em;
          text-transform: uppercase;
          border: none;
          cursor: pointer;
          transition: all 0.4s cubic-bezier(0.23, 1, 0.32, 1);
          margin-top: 0px;
          display: inline-flex;
          align-items: center;
          gap: 12px;
          box-shadow: 0 10px 30px rgba(0,0,0,0.1);
        }
        .cfg-book-btn:hover {
          background: #ffffff !important;
          color: #000000 !important;
          transform: translateY(-3px);
          box-shadow: 0 15px 40px rgba(255, 255, 255, 0.3);
          border: 1px solid #ffffff;
        }
        .cfg-book-btn svg {
          transition: transform 0.3s;
        }
        .cfg-book-btn:hover svg {
          transform: translateX(5px);
        }

        /* Technical Details Section Styles */
        .cfg-specs-section {
          padding: 40px 0;
          background: #ffffff !important;
          color: #1a1a1a !important;
          position: relative;
        }
        .cfg-specs-container {
          width: 100%;
          max-width: 100%;
          margin: 0;
          padding: 0;
        }
        .cfg-specs-header {
          margin-bottom: 80px;
          padding: 0 8%;
        }
        .cfg-specs-title {
          font-family: 'Outfit', sans-serif;
          font-size: 3rem;
          line-height: 1.1;
          font-weight: 600;
          margin-bottom: 20px;
          color: #1a1a1a !important;
          letter-spacing: -0.02em;
        }
        .cfg-specs-title span {
          color: #64748b !important;
          display: block;
        }
        .cfg-specs-ref {
          font-size: 1.1rem;
          color: #1a1a1a !important;
          font-weight: 500;
          opacity: 0.8;
          margin-top: 20px;
        }
        .cfg-specs-grid {
          display: flex;
          flex-direction: column;
          gap: 40px;
          align-items: center;
          width: 100%;
          max-width: 100%;
        }
        .cfg-specs-img-wrap {
          width: 100vw;
          margin: 0;
          display: flex;
          justify-content: center;
        }
        .cfg-specs-img {
          width: 100%;
          height: auto;
          filter: drop-shadow(0 40px 80px rgba(0,0,0,0.12));
        }
        .cfg-spec-accordion {
          border-top: 1px solid #e5e5e5;
          width: 100%;
          max-width: 1000px; /* Optional cap for desktop */
        }
        .cfg-spec-item {
          border-bottom: 1px solid #e5e5e5;
          width: 100%;
        }
        .cfg-spec-trigger {
          width: 100%;
          padding: 15px 0;
          display: flex;
          justify-content: space-between;
          align-items: center;
          background: none;
          border: none;
          cursor: pointer;
          text-align: left;
          transition: all 0.3s;
        }
        .cfg-spec-group-name {
          font-family: 'Outfit', sans-serif;
          font-size: 1.2rem;
          font-weight: 600;
          color: #1a1a1a !important;
        }
        .cfg-spec-icon {
          width: 14px;
          height: 14px;
          position: relative;
          transition: transform 0.4s cubic-bezier(0.4, 0, 0.2, 1);
        }
        .cfg-spec-icon::before,
        .cfg-spec-icon::after {
          content: '';
          position: absolute;
          background: #1a1a1a !important;
          top: 50%;
          left: 50%;
          transform: translate(-50%, -50%);
        }
        .cfg-spec-icon::before {
          width: 100%;
          height: 2px;
        }
        .cfg-spec-icon::after {
          width: 2px;
          height: 100%;
          transition: transform 0.4s;
        }
        .cfg-spec-item.active .cfg-spec-icon {
          transform: rotate(135deg);
        }
        .cfg-spec-content {
          max-height: 0;
          overflow: hidden;
          transition: max-height 0.6s cubic-bezier(0.4, 0, 0.2, 1);
        }
        .cfg-spec-item.active .cfg-spec-content {
          max-height: 1200px;
        }
        .cfg-spec-inner {
          padding-bottom: 20px;
        }
        .cfg-spec-row {
          display: flex;
          justify-content: space-between;
          padding: 18px 0;
          font-size: 1.1rem;
          border-bottom: 1px solid #f5f5f5;
        }
        .cfg-spec-row:last-child {
          border-bottom: none;
        }
        .cfg-spec-row.full-width-row {
          display: flex;
          flex-direction: column;
          align-items: flex-start;
          width: 100%;
          border-bottom: none;
          padding: 14px 0 18px;
        }
        .cfg-spec-label {
          color: #1a1a1a !important;
          font-weight: 600;
          width: 45%;
          word-wrap: break-word;
        }
        .cfg-spec-label.full-width-label {
          width: 100% !important;
          margin-bottom: 8px;
        }
        .cfg-spec-value {
          color: #444444 !important;
          text-align: left;
          width: 50%;
          line-height: 1.5;
        }
        .cfg-spec-value.full-width-val,
        .cfg-spec-row.full-width-row .cfg-spec-value {
          width: 100% !important;
          text-align: left !important;
          font-size: 1rem;
          line-height: 1.7;
          color: #333333 !important;
        }

        @media (max-width: 640px) {
          .cfg-spec-row {
            padding: 15px 0;
          }
          .cfg-spec-label {
            width: 40%;
          }
          .cfg-spec-value {
            width: 55%;
          }
          .cfg-spec-row.full-width-row {
            flex-direction: column !important;
            width: 100% !important;
            padding: 10px 0 15px !important;
          }
          .cfg-spec-row.full-width-row .cfg-spec-label,
          .cfg-spec-row.full-width-row .cfg-spec-value {
            width: 100% !important;
            text-align: left !important;
            font-size: 0.95rem;
            line-height: 1.65;
          }
        }

        @media (max-width: 1024px) {
          .cfg-specs-grid {
            grid-template-columns: 1fr;
            gap: 40px;
            padding: 0 5%;
          }
          .cfg-specs-title {
            font-size: 1.8rem;
          }
          .cfg-specs-header {
            margin-bottom: 40px;
            padding: 0 5%;
          }
          .cfg-specs-img-wrap {
            position: relative;
            top: 0;
            order: -1;
          }
        }

      `}</style>

      {/* Top right CTA removed - now placed below price in hero section */}

      <div className="cfg-page-pagination">
        {['hero', 'description', 'specs', 'heritage'].map((id) => (
          <div
            key={id}
            className={`cfg-pagination-bar ${activeSection === id ? 'active' : ''}`}
            onClick={() => {
              const el = document.getElementById(id);
              if (el) {
                el.scrollIntoView({ behavior: 'smooth' });
              }
            }}
          />
        ))}
      </div>

      <div className="cfg-content-wrapper">
        {isConfiguredView && (
          <div className="top-actions">
            <button onClick={() => router.push(`/products`)} className="close-btn">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <line x1="18" y1="6" x2="6" y2="18"></line>
                <line x1="6" y1="6" x2="18" y2="18"></line>
              </svg>
            </button>
          </div>
        )}

        <section id="hero" className={`cfg-hero ${product.heroBgImage ? 'has-bg-image' : ''}`} ref={heroRef} style={!product.heroBgImage ? { background: activeBgColor || 'radial-gradient(circle at center, #ffffff 0%, #e8edf3 100%)' } : {}}>
          {product.heroBgImage ? (
            <>
              <div
                style={{
                  position: 'absolute',
                  inset: 0,
                  backgroundImage: `url(${getFileUrl(product.heroBgImage)})`,
                  backgroundSize: 'cover',
                  backgroundPosition: 'center',
                  zIndex: 0
                }}
              />
              <div style={{ position: 'absolute', inset: 0, background: 'linear-gradient(to bottom, rgba(0,0,0,0.3) 0%, rgba(0,0,0,0.8) 100%)', zIndex: 1 }} />
            </>
          ) : (
            <div className="cfg-hero-aura"></div>
          )}

          {/* Focused Visual Carousel / Single Visual Container */}
          <div className="cfg-hero-main-visual" style={{ zIndex: 10 }}>
            {showHeroCarousel ? (
              <div className="cfg-hero-carousel-wrap">
                <Swiper
                  onSwiper={(swiper) => {
                    heroSwiperRef.current = swiper;
                  }}
                  centeredSlides={true}
                  slidesPerView={1.35}
                  spaceBetween={14}
                  initialSlide={initialComboIndex}
                  speed={550}
                  grabCursor={true}
                  loop={productCombos.length >= 5}
                  onSlideChange={(swiper) => {
                    const newIndex = swiper.realIndex;
                    if (newIndex < 0 || newIndex >= productCombos.length) return;
                    setActiveComboIndex(newIndex);
                    setIsAdded(false);
                    setSelectedAngleSrc(null);
                    if (productCombos[newIndex]) {
                      const targetCombo = productCombos[newIndex];
                      const targetVarId = targetCombo.variantId || targetCombo.id;
                      if (
                        targetVarId &&
                        typeof window !== 'undefined' &&
                        window.location.pathname.startsWith('/explore')
                      ) {
                        const url = new URL(window.location.href);
                        if (url.searchParams.get('variant') !== String(targetVarId)) {
                          url.searchParams.set('variant', targetVarId);
                          window.history.replaceState(null, '', url.toString());
                        }
                      }
                    }
                  }}
                  breakpoints={{
                    480: {
                      slidesPerView: 1.45,
                      spaceBetween: 18,
                    },
                    768: {
                      slidesPerView: 1.6,
                      spaceBetween: 28,
                    },
                    1024: {
                      slidesPerView: 1.85,
                      spaceBetween: 36,
                    },
                    1280: {
                      slidesPerView: 2.2,
                      spaceBetween: 44,
                    }
                  }}
                  className="cfg-hero-swiper"
                >
                  {productCombos.map((combo, idx) => {
                    const isCenter = idx === activeComboIndex;
                    const dist = Math.abs(idx - activeComboIndex);
                    const isNearCenter =
                      dist <= 1 ||
                      (productCombos.length >= 5 && dist >= productCombos.length - 1);
                    const slideImg = isCenter && selectedAngleSrc
                      ? selectedAngleSrc
                      : (combo.img || activeDisplayHeroImg || '/assets/fylex-watch-v2/premium.png');
                    return (
                      <SwiperSlide key={combo.id || idx} className="cfg-hero-slide">
                        <div
                          className={`cfg-hero-slide-inner ${isCenter ? 'is-center' : 'is-side'}`}
                          onClick={() => {
                            if (!heroSwiperRef.current || isCenter) return;
                            if (heroSwiperRef.current.params?.loop) {
                              heroSwiperRef.current.slideToLoop(idx);
                            } else {
                              heroSwiperRef.current.slideTo(idx);
                            }
                          }}
                          title={isCenter ? (cleanConfigName(combo.name, product) || product.title) : `View ${cleanConfigName(combo.name, product)}`}
                        >
                          <img
                            src={slideImg}
                            alt={combo.name || product.title}
                            className="cfg-hero-product-img"
                            loading={isNearCenter ? 'eager' : 'lazy'}
                            fetchPriority={isCenter ? 'high' : 'auto'}
                            decoding="async"
                            onError={(e) => {
                              e.currentTarget.onerror = null;
                              e.currentTarget.src = '/assets/fylex-watch-v2/premium.png';
                            }}
                          />
                        </div>
                      </SwiperSlide>
                    );
                  })}
                </Swiper>

                {productCombos.length > 1 && (
                  <div className="cfg-hero-dots">
                    {productCombos.map((_, i) => (
                      <span
                        key={i}
                        className={`cfg-hero-dot ${i === activeComboIndex ? 'active' : ''}`}
                        onClick={() => {
                          if (heroSwiperRef.current?.params?.loop) {
                            heroSwiperRef.current.slideToLoop(i);
                          } else {
                            heroSwiperRef.current?.slideTo(i);
                          }
                        }}
                      />
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="cfg-hero-visual-box">
                <img
                  src={currentDisplayedWatch || '/assets/fylex-watch-v2/premium.png'}
                  alt={product.title}
                  className="cfg-hero-product-img"
                  onError={(e) => {
                    e.currentTarget.onerror = null;
                    e.currentTarget.src = '/assets/fylex-watch-v2/premium.png';
                  }}
                />
              </div>
            )}

            {/* ── SIDE ANGLE THUMBNAILS BAR (Final add to cart & hero angle preview) ── */}
            {sideList.length > 1 && (
              <div className="side-thumbnails-bar">
                {sideList.slice(0, 3).map((imgUrl, idx) => {
                  const isAngleActive = Boolean(
                    currentDisplayedWatch &&
                    imgUrl &&
                    normalizeKey(currentDisplayedWatch) === normalizeKey(imgUrl)
                  );
                  return (
                    <div
                      key={idx}
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedAngleSrc(imgUrl);
                      }}
                      className={`side-thumb-item ${isAngleActive ? 'active' : ''}`}
                      title={`Angle ${idx + 1}`}
                    >
                      <img
                        src={imgUrl}
                        alt={`Angle ${idx + 1}`}
                        decoding="async"
                        onError={(e) => {
                          e.currentTarget.onerror = null;
                          e.currentTarget.src = activeDisplayHeroImg || '/assets/fylex-watch-v2/premium.png';
                        }}
                      />
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Bottom Left Details */}
          <div className="cfg-details-box" style={{ zIndex: 10 }}>
            <div className="cfg-details-left">
              <h1 className="cfg-details-title" style={{ color: heroResolvedTextColor }}>{product?.title || ''}</h1>

              {hasDisplayConfig && (
                <div style={{ marginBottom: '20px', display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                  {Object.entries(activeDisplaySelections).map(([key, val]) => {
                    return (
                      <span key={key} style={{ fontSize: '0.8rem', padding: '6px 12px', background: heroHasDarkBg ? 'rgba(255,255,255,0.1)' : `${heroPillHex}14`, borderRadius: '20px', color: heroResolvedTextColor, border: heroHasDarkBg ? '1px solid rgba(255,255,255,0.2)' : `1px solid ${heroPillHex}26`, textTransform: 'capitalize', fontWeight: '500' }}>
                        <span style={{opacity: 0.6, marginRight: '4px'}}>{key}:</span> {val}
                      </span>
                    );
                  })}
                </div>
              )}
              <div className="cfg-price-add-row">
                <div className="cfg-details-price flex items-baseline gap-2.5" style={{ color: heroResolvedTextColor }}>
                  <span>{activeDisplayPrice}</span>
                  {activeDisplayData?.isDiscounted && activeDisplayData?.formattedComparePrice && (
                    <span className="line-through text-sm opacity-60 font-normal">
                      {activeDisplayData.formattedComparePrice}
                    </span>
                  )}
                  {activeDisplayData?.isDiscounted && activeDisplayData?.discountPercent > 0 && (
                    <span className={`px-2 py-0.5 text-[11px] font-bold rounded-full border ${
                      heroHasDarkBg || !isLightPageBg
                        ? 'bg-amber-500/20 text-amber-300 border-amber-500/30'
                        : 'bg-amber-500/15 text-amber-700 border-amber-600/30'
                    }`}>
                      {activeDisplayData.discountPercent}% OFF
                    </span>
                  )}
                </div>

                {!hasDisplayConfig && (
                  <div style={{ marginTop: '12px', marginBottom: '8px' }}>
                    {product?.productType === 'simple' ? (
                      <button onClick={handleBookNow} className="cfg-hero-cta-btn">Book Now</button>
                    ) : (
                      <Link href={`/configure?watch=${product?.id}`} className="cfg-hero-cta-btn">BUILD YOUR WATCH</Link>
                    )}
                  </div>
                )}

                <div className="cfg-actions-group" style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
                  {hasDisplayConfig && (
                    <button 
                      className={`cfg-add-now-btn cfg-book-btn ${isAdded ? 'btn-added' : ''}`} 
                      onClick={handleBookNow}
                    >
                      {isAdded ? '✓ Added' : 'Add to Cart'}
                    </button>
                  )}
                  {isAdded && (
                    <Link 
                      href="/cart" 
                      className="cfg-add-now-btn" 
                      style={{ background: '#22c55e', color: '#ffffff', textDecoration: 'none', border: '1px solid #22c55e', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700 }}
                    >
                      Go to Cart →
                    </Link>
                  )}
                  {hasDisplayConfig && (
                    <div className="cfg-details-right" style={{ color: heroResolvedTextColor }}>
                      <div
                        className={`cfg-fav-inline ${isInWishlist(activeDisplayVariantId) ? 'active' : ''}`}
                        onClick={() => toggleWishlist({ ...product, variantId: activeDisplayVariantId, id: product.id })}
                        title={isInWishlist(activeDisplayVariantId) ? 'Remove from Favourite' : 'Add to Favourite'}
                      >
                        <svg
                          viewBox="0 0 24 24"
                          fill={isInWishlist(activeDisplayVariantId) ? "currentColor" : "none"}
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"></path>
                        </svg>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Far Right Vertical Nav */}
          {isGeneralMode && (
            <div className="cfg-vert-nav" style={{ zIndex: 10 }}>
              {productsData.map((p, idx) => (
                <div
                  key={p.id}
                  className={`cfg-nav-dash ${initialIndex === idx ? 'active' : ''}`}
                  style={product?.discoverHeroBgImage && initialIndex === idx ? { background: '#ffffff' } : product?.discoverHeroBgImage ? { background: 'rgba(255,255,255,0.4)' } : {}}
                  onClick={() => {
                    const params = new URLSearchParams(searchParams);
                    params.set('watch', p.id);
                    router.push(`?${params.toString()}`, { scroll: false });
                  }}
                />
              ))}
            </div>
          )}
        </section>

        {/* ── SECONDARY SECTION ("your timepiece") ── */}
        {product?.longDesc ? (
          <section id="description" className="cfg-desc-section" style={{
            background: activeBgColor || '#ffffff',
            color: activeTextColor || '#111111'
          }}>
                  <div className="cfg-mist-layer" style={{
                    background: `radial-gradient(circle at 70% 40%, ${activeAccentColor || '#c4a35a'}22 0%, transparent 70%)`
                  }}></div>
                  <div className="cfg-desc-content" style={{ position: 'relative', zIndex: 2 }}>
                    <span className="cfg-heritage-eyebrow" style={{ color: isLightPageBg ? '#666666' : '#aaaaaa' }}>your timepiece.</span>
                    <h2 className="cfg-desc-heading" style={{ color: activeTextColor || '#111111' }}>{activeDisplaySubtitle}</h2>
                    {product.longDesc.startsWith('<') ? (
                      <div className="cfg-desc-text" dangerouslySetInnerHTML={{ __html: product.longDesc }} />
                    ) : (
                      <p className="cfg-desc-text">{product.longDesc.replace(/<[^>]*>/g, '')}</p>
                    )}
                  </div>
                  {effectiveImageCount >= 2 && !isConfiguredMode && (
                    <div className="cfg-desc-img-wrap" style={{ position: 'relative', zIndex: 2 }}>
                      <img 
                        src={displayStoryImg || '/assets/fylex-watch-v2/premium.png'} 
                        alt={product?.title || 'Timepiece'} 
                        className="cfg-desc-img" 
                        onError={(e) => {
                          e.currentTarget.onerror = null;
                          e.currentTarget.src = '/assets/fylex-watch-v2/premium.png';
                        }}
                      />
                    </div>
                  )}
                </section>
              ) : (
                <section id="description" className="cfg-desc-section" style={{
                  background: activeBgColor || '#000000',
                  color: activeTextColor || '#ffffff'
                }}>
                  <div className="cfg-mist-layer" style={{
                    background: `radial-gradient(circle at 70% 40%, rgba(255, 255, 255, 0.08) 0%, transparent 70%)`
                  }}></div>
                  <div className="cfg-desc-content" style={{ position: 'relative', zIndex: 2 }}>
                    <span className="cfg-heritage-eyebrow" style={{ color: isLightPageBg ? '#666666' : '#aaaaaa', display: 'block', marginBottom: '15px' }}>your timepiece.</span>
                    <h2 className="cfg-desc-heading" style={{ color: activeTextColor || '#ffffff' }}>A final combination ready to be worn.</h2>
                    <p className="cfg-desc-text" style={{ color: isLightPageBg ? '#444444' : '#aaaaaa' }}>
                      Every Watch Begins With A Choice. Assembled By Us, Your Combination Ready To Be Worn.
                    </p>
                  </div>
                  {effectiveImageCount >= 2 && !isConfiguredMode && (
                    <div className="cfg-desc-img-wrap">
                      <img 
                        src={displayStoryImg || '/assets/fylex-watch-v2/premium.png'} 
                        alt={product.title} 
                        className="cfg-desc-img" 
                        onError={(e) => {
                          e.currentTarget.onerror = null;
                          e.currentTarget.src = '/assets/fylex-watch-v2/premium.png';
                        }}
                      />
                    </div>
                  )}
                </section>
              )}

              {product.videoUrl && (
                <section className="cfg-video-section">
                  <div className="cfg-video-wrap">
                    <video
                      src={product.videoUrl}
                      autoPlay
                      loop
                      muted
                      defaultMuted
                      preload="auto"
                      playsInline
                      style={{ width: '100%', height: '100%', objectFit: 'cover', pointerEvents: 'none' }}
                    />
                  </div>
                </section>
              )}
              {/* ── TECHNICAL DETAILS SECTION ── */}
              <section id="specs" className="cfg-specs-section">
                <div className="cfg-specs-container">
                  <div className="cfg-specs-header">
                    <h2 className="cfg-specs-title">
                      More {product.title}
                      <span>technical details</span>
                    </h2>
                  </div>

                  <div className="cfg-specs-grid" style={ (effectiveImageCount < 3 || isConfiguredMode) ? { gridTemplateColumns: '1fr' } : {} }>
                    {effectiveImageCount >= 3 && !isConfiguredMode && (
                      <div className="cfg-specs-img-wrap">
                        <img 
                          src={displaySpecsImg || '/assets/fylex-watch-v2/premium.png'} 
                          alt={product.title} 
                          className="cfg-specs-img" 
                          onError={(e) => {
                            e.currentTarget.onerror = null;
                            e.currentTarget.src = '/assets/fylex-watch-v2/premium.png';
                          }}
                        />
                      </div>
                    )}

                    <div className="cfg-spec-accordion" style={{ width: '100%' }}>
                      {(() => {
                        const specKeys = Object.keys(product.specs || {});
                        const currentActiveGroup = activeSpecGroup === 'NONE' ? null : (activeSpecGroup || specKeys[0]);

                        return specKeys.map((groupName, idx) => (
                          <div key={groupName} className={`cfg-spec-item ${currentActiveGroup === groupName ? 'active' : ''}`}>
                            <button
                              className="cfg-spec-trigger"
                              onClick={() => setActiveSpecGroup(currentActiveGroup === groupName ? 'NONE' : groupName)}
                            >
                              <span className="cfg-spec-group-name">{groupName}</span>
                              <div className="cfg-spec-icon"></div>
                            </button>
                            <div className="cfg-spec-content">
                              <div className="cfg-spec-inner">
                                {(product.specs[groupName] || []).map((spec, sIdx) => {
                                  const labelText = (spec.label || '').trim();
                                  const valText = (spec.value || '').trim();
                                  const isDescGroup = groupName.toLowerCase().includes('description') || groupName.toLowerCase().includes('about') || groupName.toLowerCase().includes('detail');
                                  const isFullParagraph = !labelText || labelText.toLowerCase() === groupName.toLowerCase() || labelText.toLowerCase() === 'description' || valText.length > 80;

                                  if (isDescGroup || isFullParagraph) {
                                    return (
                                      <div key={sIdx} className="cfg-spec-row full-width-row">
                                        {labelText && labelText.toLowerCase() !== groupName.toLowerCase() && labelText.toLowerCase() !== 'description' && (
                                          <span className="cfg-spec-label full-width-label">{labelText}</span>
                                        )}
                                        <span className="cfg-spec-value full-width-val">
                                          {valText || labelText}
                                        </span>
                                      </div>
                                    );
                                  }

                                  return (
                                    <div key={sIdx} className="cfg-spec-row">
                                      <span className="cfg-spec-label">{spec.label}</span>
                                      <span className="cfg-spec-value">{spec.value}</span>
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          </div>
                        ));
                      })()}
                    </div>
                  </div>
                </div>
              </section>

        {/* ── WATCH-SPECIFIC COLLECTOR TESTIMONIALS (Between More Information and Straps / Box) ── */}
        {product?.id && (
          <CommunityReviewsGallery
            productId={product.id}
            productName={product.title}
            defaultVariantLabel={
              hasDisplayConfig && Object.keys(activeDisplaySelections).length > 0
                ? `${product.title} • ${Object.values(activeDisplaySelections).filter(Boolean).join(' • ')}`
                : product.title
            }
            sectionId="watch-reviews"
            active={true}
            onReviewsChange={() => {
              if (typeof window !== 'undefined') {
                requestAnimationFrame(() => ScrollTrigger?.refresh?.());
              }
            }}
          />
        )}

        {/* ── COMPATIBLE BELTS SECTION (DESKTOP AUTOMATIC HORIZONTAL PINNED SCROLL) ── */}
        {product.productBelts?.length > 0 && (
          <section 
            ref={strapsSectionRef}
            className="cfg-belts-pinned-section"
            style={{ 
              background: '#f5f5f3', 
              width: '100%', 
              position: 'relative',
              overflow: 'hidden',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'center',
              minHeight: '100vh',
              padding: '60px 0'
            }}
          >
            <div style={{ width: '100%', maxWidth: '1600px', margin: '0 auto', padding: '0 40px' }}>
              {/* Header */}
              <div style={{ marginBottom: '36px', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', flexWrap: 'wrap', gap: '16px' }}>
                <div>
                  <p style={{ fontSize: '11px', fontWeight: 700, letterSpacing: '0.2em', textTransform: 'uppercase', color: '#333', marginBottom: '10px' }}>Compatible Straps</p>
                  <h2 style={{ fontSize: 'clamp(28px, 4vw, 48px)', fontWeight: 300, fontFamily: 'Georgia, serif', color: '#111', letterSpacing: '-0.02em', lineHeight: 1.1 }}>
                    Add to the look
                  </h2>
                </div>
                <div style={{ fontSize: '12px', fontWeight: 600, color: '#666', letterSpacing: '0.1em', textTransform: 'uppercase', display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <span>Scroll down to explore all straps</span> →
                </div>
              </div>

              {/* Horizontally Pinned Track Container */}
              <div 
                ref={strapsTrackRef}
                className="cfg-belts-track-row"
                style={{ 
                  display: 'flex', 
                  gap: '28px', 
                  willChange: 'transform',
                  paddingBottom: '24px',
                  paddingTop: '8px'
                }}
              >
                {product.productBelts.map(belt => (
                  <div key={belt.id} className="group" style={{ 
                    flex: '0 0 280px', 
                    width: '280px', 
                    scrollSnapAlign: 'start',
                    background: '#ffffff',
                    borderRadius: '16px',
                    padding: '20px',
                    boxShadow: '0 10px 30px rgba(0,0,0,0.03)',
                    border: '1px solid #eaeaea',
                    transition: 'all 0.3s ease'
                  }}>
                    {/* Image box */}
                    <div
                      style={{
                        background: '#f9f9f8',
                        borderRadius: '12px',
                        overflow: 'hidden',
                        position: 'relative',
                        paddingBottom: '110%',
                        marginBottom: '16px',
                        transition: 'background 0.3s',
                      }}
                    >
                      {belt.image ? (
                        <img
                          src={belt.image}
                          alt={belt.name}
                          style={{
                            position: 'absolute',
                            inset: 0,
                            width: '100%',
                            height: '100%',
                            objectFit: 'contain',
                            padding: '0px',
                            transition: 'transform 0.6s cubic-bezier(0.25,0.46,0.45,0.94)',
                          }}
                          className="group-hover:scale-105"
                        />
                      ) : (
                        <div style={{
                          position: 'absolute', inset: 0,
                          display: 'flex', alignItems: 'center', justifyContent: 'center',
                          color: '#666', fontSize: '12px', textTransform: 'uppercase', letterSpacing: '0.1em'
                        }}>No Image</div>
                      )}
                    </div>

                    {/* Info */}
                    <div style={{ paddingBottom: '4px' }}>
                      <h3 style={{ fontSize: '18px', fontWeight: 500, fontFamily: 'Georgia, serif', color: '#111', lineHeight: 1.25, marginBottom: '6px' }}>{belt.name}</h3>
                      <p style={{ fontSize: '15px', fontWeight: 600, letterSpacing: '0.05em', color: '#111', marginBottom: '14px' }}>₹{(belt.price || 0).toLocaleString()}</p>

                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          if (!addedBelts[belt.id]) {
                            addToCart(`belt-${belt.id}`, 1, { title: belt.name, price: belt.price, image: belt.image });
                            setAddedBelts(prev => ({ ...prev, [belt.id]: true }));
                          }
                        }}
                        style={{
                          width: '100%',
                          display: 'block',
                          textAlign: 'center',
                          padding: '10px 18px',
                          fontSize: '10px',
                          fontWeight: 700,
                          letterSpacing: '0.12em',
                          textTransform: 'uppercase',
                          border: addedBelts[belt.id] ? '1px solid #111' : '1px solid #111',
                          background: addedBelts[belt.id] ? '#111' : 'transparent',
                          color: addedBelts[belt.id] ? '#fff' : '#111',
                          cursor: addedBelts[belt.id] ? 'default' : 'pointer',
                          transition: 'all 0.25s',
                          borderRadius: '999px',
                        }}
                        onMouseEnter={(e) => { if (!addedBelts[belt.id]) { e.currentTarget.style.background = '#111'; e.currentTarget.style.color = '#fff'; } }}
                        onMouseLeave={(e) => { if (!addedBelts[belt.id]) { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = '#111'; } }}
                      >
                        {addedBelts[belt.id] ? '✓ Added to Cart' : 'Add to Cart'}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </section>
        )}

        {/* ── 100% EDGE-TO-EDGE FULL-WIDTH HERO PACKAGING BANNER ── */}
        {product.productBoxes?.length > 0 && (() => {
          const mainBox = product.productBoxes[0];
          const boxImg = mainBox?.image;
          const defaultParagraph = "A watch is more than something you wear—it's something you carry through life's defining moments. The FYLEX Travel Case is thoughtfully crafted to protect your timepiece wherever those moments take you.\n\nWrapped in premium leather and lined with a soft protective interior, it offers security without compromising on elegance. Compact, refined, and built with the same attention to detail that defines every FYLEX creation. Wherever you go, your time travels with you.\n\nIt's Your Time.";
          let rawDesc = mainBox?.description || defaultParagraph;
          let cleanDesc = rawDesc.trim();
          if (!cleanDesc) {
            cleanDesc = defaultParagraph;
          }

          // Ensure box name/title is a clean title and not the long description paragraph
          const rawBoxName = mainBox?.name?.trim() || '';
          const isLongName = rawBoxName.length >= 50 || rawBoxName.toLowerCase().includes('inspired by');
          const displayBoxName = (!isLongName && rawBoxName && rawBoxName !== cleanDesc)
            ? rawBoxName
            : 'DESIGNED FOR EVERY JOURNEY';

          return (
            <section style={{ 
              width: '100%', 
              background: '#ffffff', 
              padding: '0 0 60px 0', 
              margin: 0,
              borderTop: '1px solid #e5e5e0', 
              borderBottom: '1px solid #e5e5e0',
              overflow: 'hidden'
            }}>
              {/* 100% Edge-to-Edge Full-Width Image Hero (No Padding, No Margin) */}
              <div style={{ 
                width: '100%', 
                margin: 0, 
                padding: 0, 
                background: '#f9f9f8', 
                overflow: 'hidden' 
              }}>
                {boxImg ? (
                  <img
                    src={boxImg}
                    alt={displayBoxName}
                    style={{
                      width: '100%',
                      height: 'auto',
                      maxHeight: '75vh',
                      objectFit: 'contain',
                      display: 'block',
                      margin: '0 auto',
                      padding: 0
                    }}
                  />
                ) : (
                  <div style={{ padding: '80px 20px', textAlign: 'center', color: '#888' }}>
                    <span style={{ fontSize: '48px', display: 'block', marginBottom: '16px' }}>📦</span>
                    <p style={{ fontSize: '13px', letterSpacing: '0.15em', textTransform: 'uppercase', fontWeight: 600 }}>DESIGNED FOR EVERY JOURNEY</p>
                  </div>
                )}
              </div>

              {/* Single Clean Details Bar Underneath */}
              <div style={{ maxWidth: '1400px', margin: '0 auto', padding: '40px 30px 0 30px', width: '100%' }}>
                <div style={{ 
                  display: 'flex', 
                  flexWrap: 'wrap', 
                  alignItems: 'center', 
                  justifyContent: 'space-between', 
                  gap: '24px' 
                }}>
                  <div style={{ flex: '1 1 500px', maxWidth: '850px' }}>
                    <p style={{ fontSize: '11px', fontWeight: 700, letterSpacing: '0.25em', textTransform: 'uppercase', color: '#006039', marginBottom: '8px' }}>
                      Included Packaging
                    </p>
                    <h3 style={{ fontSize: '26px', fontWeight: 400, fontFamily: 'Georgia, serif', color: '#111', marginBottom: '16px', letterSpacing: '0.04em', textTransform: 'uppercase' }}>
                      {displayBoxName}
                    </h3>
                    <div style={{ fontSize: '15px', color: '#555', lineHeight: 1.7, margin: 0 }}>
                      {cleanDesc.split('\n\n').map((para, pIdx) => (
                        <p
                          key={pIdx}
                          style={{
                            marginBottom: pIdx < cleanDesc.split('\n\n').length - 1 ? '14px' : '0',
                            fontWeight: para.includes("It's Your Time") ? '700' : '400',
                            color: para.includes("It's Your Time") ? '#111' : '#555',
                            letterSpacing: para.includes("It's Your Time") ? '0.12em' : 'normal',
                            textTransform: para.includes("It's Your Time") ? 'uppercase' : 'none',
                            fontSize: para.includes("It's Your Time") ? '14px' : '15px'
                          }}
                        >
                          {para}
                        </p>
                      ))}
                    </div>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
                    <span style={{ 
                      fontSize: '12px', 
                      fontWeight: 700, 
                      letterSpacing: '0.15em', 
                      textTransform: 'uppercase', 
                      color: '#006039', 
                      background: '#e6f4ed', 
                      padding: '12px 24px', 
                      borderRadius: '999px',
                      border: '1px solid #bce3d0'
                    }}>
                      ✓ Included with order
                    </span>
                  </div>
                </div>
              </div>
            </section>
          );
        })()}
      </div>

      {/* ═══ ELEGANT LIGHT INFO MODAL ═══ */}
      <div className={`cfg-modal-overlay ${activeModalData ? 'show' : ''}`} onClick={closeInfoModal}>
        <div className="cfg-modal-box" onClick={(e) => e.stopPropagation()}>
          <div className="cfg-modal-header">
            <h3 className="cfg-modal-title">Sold Configurations</h3>
            <button className="cfg-modal-close" onClick={closeInfoModal}>✕</button>
          </div>
          <div className="cfg-modal-content" data-lenis-prevent="true" onWheel={(e) => e.stopPropagation()} onTouchMove={(e) => e.stopPropagation()}>
            {activeModalData?.combinations?.length > 0 ? (
              activeModalData.combinations.map((combo) => (
                <div key={combo.id} className="cfg-combo-item" onClick={() => handleComboClick(combo)}>
                  <div className="cfg-combo-img-wrap">
                    <img 
                      src={combo.img || '/assets/fylex-watch-v2/premium.png'} 
                      alt={`Combo ${combo.id}`} 
                      onError={(e) => {
                        e.currentTarget.onerror = null;
                        e.currentTarget.src = '/assets/fylex-watch-v2/premium.png';
                      }}
                    />
                  </div>
                  <div className="cfg-combo-details">
                    <span className="cfg-combo-name">{cleanConfigName(combo.name, activeModalData)}</span>
                    <span className="cfg-combo-status">Exclusive Build &bull; {(combo.fakeSoldCount && Number(combo.fakeSoldCount) > 0) ? combo.fakeSoldCount : 4} Built</span>
                  </div>
                  <div className="cfg-combo-chevron">&#8250;</div>
                </div>
              ))
            ) : (
              <div style={{ padding: '60px 40px', textAlign: 'center', color: '#888', fontSize: '0.95rem' }}>
                No configurations have been registered yet.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export default function Discover() {
  return (
    <Suspense fallback={<div>Loading Discovery...</div>}>
      <DiscoverContent />
    </Suspense>
  );
}
