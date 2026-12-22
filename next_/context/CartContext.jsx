"use client";
import React, { createContext, useContext, useState, useEffect } from 'react';
import { fetchCart, addToCartApi, removeFromCartApi, updateCartQtyApi, mergeCartApi } from '../lib/api';
import { useAuth } from './AuthContext';
import { useToast } from './ToastContext';
import { resolveProductImage, getDisplayData, extractVariantAttributesList, buildConfiguredVariantUrl } from '../lib/utils';
import { eventBus, EVENTS } from '../lib/events';
import { trackMetaAddToCart } from '../lib/metaPixel';

const CartContext = createContext(null);

export function CartProvider({ children }) {
  const [items, setItems] = useState([]);
  const [totals, setTotals] = useState({ subtotal: 0, grandTotal: 0 });
  const [loading, setLoading] = useState(false);
  const [processingItems, setProcessingItems] = useState(new Set()); // IDs of items currently being updated
  const { user, guestId, hasExistingGuestSession } = useAuth() || {};
  const { success, error: toastError, info } = useToast() || {};
  const userId = user?.id || guestId;

  const mapCartData = (data) => {
    const cartItems = data?.items || [];
    const mapped = cartItems.map(item => {
        if (item.belt) {
            const b = item.belt;
            const bImg = b.image || b.imageUrl || b.img || b.beltImage || b.filePath || b.mediaUrl || b.media;
            let finalImage = null;
            if (bImg) {
                if (typeof bImg === 'string') {
                    finalImage = bImg;
                } else if (typeof bImg === 'object') {
                    finalImage = bImg.url || bImg.path || bImg.filePath || bImg.fileName || bImg.media?.url || bImg.media?.path;
                }
            }
            if (!finalImage || String(finalImage).trim() === '') {
                finalImage = '/assets/fylex-watch-v2/everose-gold.png';
            }

            return {
                id: item.id.toString(),
                productId: 'belt-' + b.id,
                variantId: 'belt-' + b.id,
                sku: 'BELT-' + b.id,
                title: b.name || 'Watch Belt',
                subtitle: 'Belt',
                unitPrice: Number(item.unitPrice || 0),
                total: Number(item.total || 0),
                image: finalImage,
                qty: item.quantity,
            };
        }

        const variant = item.productVariant;
        const product = variant?.product;
        if (!variant || !product) return null;

        const display = getDisplayData(product, variant);
        const redirectUrl = buildConfiguredVariantUrl(
            product.id,
            {
                variantId: variant.id,
                attributes: extractVariantAttributesList(variant),
            },
            '/configured'
        );
        return {
            ...display,
            id: item.id.toString(),
            productId: product.id.toString(),
            variantId: variant.id.toString(),
            sku: display.sku,
            title: display.name,
            subtitle: display.subtitle, // Already standardized in utils.js
            unitPrice: Number(item.unitPrice || 0),
            total: Number(item.total || 0),
            image: display.image,
            redirectUrl,
            qty: item.quantity,
        };
    }).filter(Boolean);

    setItems(mapped);
    const subtotalFromItems = mapped.reduce((sum, item) => sum + (Number(item.total) || (Number(item.unitPrice) * Number(item.qty || 1))), 0);
    const calculatedSubtotal = Number(data?.subtotal) > 0 ? Number(data.subtotal) : subtotalFromItems;
    setTotals({
        subtotal: calculatedSubtotal,
        grandTotal: Number(data?.grandTotal) > 0 ? Number(data.grandTotal) : calculatedSubtotal
    });
  };

  const getEffectiveUserId = () => {
    if (userId) return userId;
    if (typeof window !== 'undefined') {
      let gid = localStorage.getItem('fylexx_guest_id');
      if (!gid) {
        gid = `gst_${Math.random().toString(36).substring(2, 15)}_${Date.now()}`;
        localStorage.setItem('fylexx_guest_id', gid);
      }
      return gid;
    }
    return 'gst_anon';
  };

  const loadCart = async () => {
    const activeId = getEffectiveUserId();
    if (!activeId) return;
    setLoading(true);
    try {
        const result = await fetchCart(activeId);
        if (result.success) {
            mapCartData(result.data);
        } else {
            if (result.error && result.error.includes('expired')) {
                setItems([]);
                setTotals({ subtotal: 0, grandTotal: 0 });
            }
        }
    } finally {
        setLoading(false);
    }
  };

  useEffect(() => {
    const initAndMerge = async () => {
      if (user?.id && typeof window !== 'undefined') {
        const storedGuestId = localStorage.getItem('fylexx_guest_id');
        if (storedGuestId) {
          try {
            await mergeCartApi(storedGuestId, user.id);
            localStorage.removeItem('fylexx_guest_id');
          } catch (err) {
            console.error('Failed to merge guest cart on login:', err);
          }
        }
        await loadCart();
        return;
      }

      // Skip cold-guest DB round-trip when a brand-new guest ID was just minted on this page load
      if (!user?.id && !hasExistingGuestSession) {
        return;
      }

      await loadCart();
    };
    initAndMerge();
    const unsub = eventBus.on(EVENTS.CART_UPDATED, loadCart);
    return () => unsub();
  }, [user?.id, userId, hasExistingGuestSession]);

  const addToCart = async (variantId, quantity = 1) => {
    const activeId = getEffectiveUserId();
    
    setLoading(true);
    try {
        const result = await addToCartApi(activeId, variantId, quantity);
        if (result.success) {
            mapCartData(result.data);
            eventBus.emit(EVENTS.CART_UPDATED);

            // Fire Meta Pixel AddToCart with exact INR value & currency
            try {
                const rawItems = result.data?.items || [];
                const vStr = String(variantId);
                const matched = rawItems.find((it) =>
                    vStr.startsWith('belt-')
                        ? `belt-${it.beltId}` === vStr
                        : String(it.productVariantId) === vStr
                );
                const unitPrice = Number(
                    matched?.unitPrice ||
                    matched?.productVariant?.price ||
                    matched?.belt?.price ||
                    0
                );
                const qtyAdded = Math.max(1, Number(quantity || 1));
                const itemName =
                    matched?.productVariant?.product?.name ||
                    matched?.belt?.name ||
                    'FYLEX Timepiece';
                const itemSku =
                    matched?.productVariant?.sku ||
                    (matched?.beltId ? `BELT-${matched.beltId}` : vStr);

                trackMetaAddToCart({
                    id: vStr,
                    sku: itemSku,
                    name: itemName,
                    quantity: qtyAdded,
                    unitPrice,
                    value: Number((unitPrice * qtyAdded).toFixed(2)),
                });
            } catch (pixelErr) {
                console.warn('Meta AddToCart tracking skipped:', pixelErr);
            }
        } else {
            if (toastError) toastError(result.error || 'Failed to add to cart');
        }
        return result;
    } catch (err) {
        console.error('Add to cart failed:', err);
        if (toastError) toastError('Failed to add to cart');
        return { success: false, error: err.message };
    } finally {
        setLoading(false);
    }
  };

  const removeFromCart = async (id) => {
    if (!userId) return;
    setProcessingItems(prev => new Set(prev).add(id));
    try {
        const result = await removeFromCartApi(userId, id);
        if (result.success) {
            mapCartData(result.data);
            eventBus.emit(EVENTS.CART_UPDATED);
            if (info) info('Removed from cart');
        }
    } catch (err) {
        console.error('Remove from cart failed:', err);
        if (toastError) toastError('Failed to remove item');
    } finally {
        setProcessingItems(prev => {
            const next = new Set(prev);
            next.delete(id);
            return next;
        });
    }
  };

  const updateQty = async (id, delta) => {
    if (!userId) return;
    const item = items.find(i => i.id === id);
    if (!item) return;
    
    const newQty = Math.max(1, item.qty + delta);
    if (newQty === item.qty) return;

    setProcessingItems(prev => new Set(prev).add(id));
    try {
        const result = await updateCartQtyApi(userId, id, newQty);
        if (result.success) {
            mapCartData(result.data);
            eventBus.emit(EVENTS.CART_UPDATED);
        } else {
            if (toastError) toastError(result.error || 'Failed to update quantity');
        }
    } catch (err) {
        console.error('Update cart qty failed:', err);
    } finally {
        setProcessingItems(prev => {
            const next = new Set(prev);
            next.delete(id);
            return next;
        });
    }
  };

  const clearCart = async () => {
    setItems([]);
    setTotals({ subtotal: 0, grandTotal: 0 });
  };

  const totalCount = items.reduce((s, i) => s + (i.qty || 0), 0);

  return (
    <CartContext.Provider value={{ 
        items, 
        totals,
        loading, 
        processingItems,
        addToCart, 
        removeFromCart, 
        updateQty, 
        clearCart, 
        totalCount, 
        refreshCart: loadCart,
        hydrateCartData: mapCartData
    }}>
      {children}
    </CartContext.Provider>
  );
}

export function useCart() {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error('useCart must be used inside CartProvider');
  return ctx;
}
