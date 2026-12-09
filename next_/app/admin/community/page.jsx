"use client";
import React, { useState, useEffect, useCallback, useRef } from 'react';
import '@/app/admin/css/custom.css';
import * as api from '@/services/adminApi';
import Loader from '@/components/admin/ui/Loader';
import ErrorBanner from '@/components/admin/ui/ErrorBanner';
import AdminModal from '@/components/admin/AdminModal';
import ConfirmModal from '@/components/admin/ui/ConfirmModal';
import PageHeader from '@/components/admin/ui/PageHeader';
import { useToast } from '@/context/ToastContext';
import { getFileUrl } from '@/lib/utils';
import MediaPickerModal from '@/components/admin/MediaPickerModal';

const CommunityPage = () => {
  const toast = useToast();
  const [images, setImages] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const [showModal, setShowModal] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formData, setFormData] = useState({
    productId: '',
    title: '',
    image: '',
    rating: '',
    authorName: '',
    authorSubtitle: '',
    testimonial: '',
    sortOrder: 0,
    isActive: true,
    rotation: 0,
  });
  const [imageFile, setImageFile] = useState(null);
  const [imagePreview, setImagePreview] = useState('');
  const [isPickerOpen, setIsPickerOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [filterTab, setFilterTab] = useState('all');
  const [watchFilter, setWatchFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [products, setProducts] = useState([]);
  const modalFileInputRef = useRef(null);

  const handleMediaSelect = (selection) => {
    if (!selection || !selection.length) return;
    const item = selection[0];
    const url = item.url || (item.fileName ? `/uploads/${item.fileName}` : '');
    setImageFile(null);
    setImagePreview('');
    setFormData(prev => ({ ...prev, image: url }));
    toast?.success?.('Image selected from Media Library');
    setIsPickerOpen(false);
  };

  const fetchImages = useCallback(async () => {
    setLoading(true);
    setError(null);
    const { data, error: err } = await api.getCommunityImages();
    if (err) {
      setError(err);
    } else {
      setImages(Array.isArray(data) ? data : []);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    fetchImages();
    api.getProducts().then((res) => {
      const list = Array.isArray(res?.data) ? res.data : [];
      setProducts(list.filter((p) => p?.id && p?.name).map((p) => ({ id: p.id, name: p.name })));
    }).catch(() => {});
  }, [fetchImages]);

  const handleFileChange = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      toast?.error?.('Please select an image file (JPG, PNG, WebP, or AVIF).');
      return;
    }
    setImageFile(file);
    const reader = new FileReader();
    reader.onload = (ev) => setImagePreview(ev.target.result);
    reader.readAsDataURL(file);
  };

  const handleRotateCard = async (e, img) => {
    e.stopPropagation();
    const nextRot = ((img.rotation || 0) + 90) % 360;
    const res = await api.updateCommunityImage(img.id, { rotation: nextRot });
    if (!res.error) {
      toast?.success?.(`Image rotated to ${nextRot}°`);
      fetchImages();
    } else {
      toast?.error?.(res.error);
    }
  };

  const handleSave = async () => {
    if (!formData.image && !imageFile) {
      toast?.error?.('Please select an image from Media Library');
      return;
    }
    setSaving(true);

    let imagePath = formData.image;

    if (imageFile) {
      const fd = new FormData();
      fd.append('file', imageFile);
      const uploadRes = await api.uploadMedia(fd);
      if (uploadRes.error) {
        toast?.error?.('Image upload failed: ' + uploadRes.error);
        setSaving(false);
        return;
      }
      const uploaded = Array.isArray(uploadRes.data) ? uploadRes.data[0] : uploadRes.data;
      imagePath = uploaded?.filePath || uploaded?.file_path || uploaded?.path || (uploaded?.fileName ? `/uploads/${uploaded.fileName}` : '');
    }

    const payload = {
      productId: formData.productId ? Number(formData.productId) : null,
      title: formData.title,
      image: imagePath,
      rating: formData.rating === '' || formData.rating === null ? null : Number(formData.rating),
      authorName: formData.authorName,
      authorSubtitle: formData.authorSubtitle,
      testimonial: formData.testimonial,
      sortOrder: Number(formData.sortOrder) || 0,
      isActive: formData.isActive,
      rotation: Number(formData.rotation) || 0,
    };

    let res;
    if (formData.id) {
      res = await api.updateCommunityImage(formData.id, payload);
    } else {
      res = await api.createCommunityImage(payload);
    }

    if (res.error) {
      toast?.error?.(res.error);
    } else {
      toast?.success?.(formData.id ? 'Image updated successfully' : 'Image added successfully');
      setShowModal(false);
      fetchImages();
    }
    setSaving(false);
  };

  const handleAdd = () => {
    setFormData({
      productId: watchFilter !== 'all' && watchFilter !== 'general' ? watchFilter : '',
      title: '',
      image: '',
      rating: '',
      authorName: '',
      authorSubtitle: '',
      testimonial: '',
      sortOrder: images.length,
      isActive: true,
      rotation: 0,
    });
    setImageFile(null);
    setImagePreview('');
    if (modalFileInputRef.current) modalFileInputRef.current.value = '';
    setShowModal(true);
  };

  const handleEdit = (img) => {
    setFormData({
      id: img.id,
      productId: img.productId ? String(img.productId) : '',
      title: img.title || '',
      image: img.image || '',
      rating: img.rating ?? '',
      authorName: img.authorName || '',
      authorSubtitle: img.authorSubtitle || '',
      testimonial: img.testimonial || '',
      sortOrder: img.sortOrder ?? 0,
      isActive: img.isActive ?? true,
      rotation: img.rotation ?? 0,
    });
    setImageFile(null);
    setImagePreview(img.image ? getFileUrl(img.image) : '');
    if (modalFileInputRef.current) modalFileInputRef.current.value = '';
    setShowModal(true);
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    const res = await api.deleteCommunityImage(deleteTarget.id);
    if (res.error) {
      toast?.error?.(res.error);
    } else {
      toast?.success?.('Image deleted');
      setDeleteTarget(null);
      fetchImages();
    }
    setDeleting(false);
  };

  const toggleStatus = async (img) => {
    const res = await api.updateCommunityImage(img.id, { isActive: !img.isActive });
    if (!res.error) {
      toast?.success?.(img.isActive ? 'Image hidden' : 'Image visible');
      fetchImages();
    }
  };

  const activeCount = images.filter(i => i.isActive).length;
  const inactiveCount = images.filter(i => !i.isActive).length;
  const withReviewCount = images.filter(i => Boolean(i.testimonial || i.authorName || Number(i.rating) > 0)).length;
  const customerReviewCount = images.filter(i => Boolean(i.submittedByCustomer)).length;

  const filteredImages = images.filter((img) => {
    if (filterTab === 'reviews' && !(img.testimonial || img.authorName || Number(img.rating) > 0)) return false;
    if (filterTab === 'customer' && !img.submittedByCustomer) return false;
    if (filterTab === 'hidden' && img.isActive) return false;
    if (watchFilter === 'general' && img.productId) return false;
    if (watchFilter !== 'all' && watchFilter !== 'general' && String(img.productId || '') !== String(watchFilter)) return false;

    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    return [img.title, img.authorName, img.authorSubtitle, img.testimonial, img.product?.name]
      .filter(Boolean)
      .some((field) => String(field).toLowerCase().includes(q));
  });

  return (
    <div className="w-full px-6 lg:px-10 xl:px-16 py-6">
      <div className="max-w-[1600px] mx-auto">
        <PageHeader
          title="Community Gallery & Reviews"
          subtitle={<span>Manage wristshot photos, star ratings &amp; customer testimonials for The <img src="/fylex.png" alt="FYLEX" style={{ height: '0.8em', display: 'inline-block', verticalAlign: 'middle', transform: 'translateY(-0.1em)' }} /> World.</span>}
          action={{ label: 'Add Review / Image', icon: 'fas fa-plus', onClick: handleAdd }}
        />

        {/* Stats Cards */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 16, marginTop: 24, marginBottom: 24 }}>
          {[
            { label: 'Total Entries', value: images.length, icon: 'fas fa-images', color: '#6366f1', bg: 'linear-gradient(135deg, #eef2ff, #e0e7ff)' },
            { label: 'With Testimonials', value: withReviewCount, icon: 'fas fa-star', color: '#d97706', bg: 'linear-gradient(135deg, #fef3c7, #fde68a)' },
            { label: 'Customer Submitted', value: customerReviewCount, icon: 'fas fa-user-check', color: '#0284c7', bg: 'linear-gradient(135deg, #e0f2fe, #bae6fd)' },
            { label: 'Active', value: activeCount, icon: 'fas fa-eye', color: '#10b981', bg: 'linear-gradient(135deg, #ecfdf5, #d1fae5)' },
            { label: 'Hidden', value: inactiveCount, icon: 'fas fa-eye-slash', color: '#6b7280', bg: 'linear-gradient(135deg, #f3f4f6, #e5e7eb)' },
          ].map((s, i) => (
            <div key={i} style={{
              background: '#fff', borderRadius: 14, border: '1px solid #e5e7eb',
              padding: '20px 24px', display: 'flex', alignItems: 'center', gap: 16,
              boxShadow: '0 1px 3px rgba(0,0,0,0.04)'
            }}>
              <div style={{
                width: 44, height: 44, borderRadius: 12, background: s.bg,
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                fontSize: 18, color: s.color
              }}>
                <i className={s.icon}></i>
              </div>
              <div>
                <div style={{ fontSize: 24, fontWeight: 700, color: '#111827', lineHeight: 1 }}>{s.value}</div>
                <div style={{ fontSize: 12, color: '#6b7280', fontWeight: 500, marginTop: 2 }}>{s.label}</div>
              </div>
            </div>
          ))}
        </div>

        {/* Gallery Grid */}
        <div style={{
          background: '#fff', borderRadius: 14, border: '1px solid #e5e7eb',
          overflow: 'hidden', boxShadow: '0 1px 3px rgba(0,0,0,0.04)'
        }}>
          <div style={{
            padding: '16px 24px', borderBottom: '1px solid #f3f4f6',
            background: 'linear-gradient(to bottom, #fafbfc, #f9fafb)',
            display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12
          }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
              <h3 style={{ fontSize: 15, fontWeight: 700, color: '#111827', margin: '0 8px 0 0' }}>
                <i className="fas fa-th-large" style={{ marginRight: 8, color: '#6366f1' }}></i>
                Gallery &amp; Testimonials
              </h3>
              {[
                { key: 'all', label: `All (${images.length})` },
                { key: 'reviews', label: `With Reviews (${withReviewCount})` },
                { key: 'customer', label: `Customer Submitted (${customerReviewCount})` },
                { key: 'hidden', label: `Hidden (${inactiveCount})` },
              ].map((t) => (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setFilterTab(t.key)}
                  style={{
                    padding: '6px 12px',
                    borderRadius: 999,
                    border: filterTab === t.key ? '1px solid #6366f1' : '1px solid #e5e7eb',
                    background: filterTab === t.key ? '#eef2ff' : '#fff',
                    color: filterTab === t.key ? '#4338ca' : '#4b5563',
                    fontSize: 12,
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
              <select
                value={watchFilter}
                onChange={(e) => setWatchFilter(e.target.value)}
                style={{
                  padding: '7px 10px',
                  borderRadius: 8,
                  border: '1px solid #d1d5db',
                  fontSize: 12,
                  fontWeight: 600,
                  color: '#374151',
                  background: '#fff',
                  outline: 'none',
                }}
              >
                <option value="all">All Watches</option>
                <option value="general">General (Homepage Only)</option>
                {products.map((p) => (
                  <option key={p.id} value={String(p.id)}>{p.name}</option>
                ))}
              </select>
              <div style={{ position: 'relative' }}>
                <i className="fas fa-search" style={{ position: 'absolute', left: 11, top: '50%', transform: 'translateY(-50%)', color: '#9ca3af', fontSize: 12 }}></i>
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search watch, customer or text..."
                  style={{
                    padding: '7px 12px 7px 30px',
                    borderRadius: 8,
                    border: '1px solid #d1d5db',
                    fontSize: 12,
                    outline: 'none',
                    background: '#fff',
                    width: 220,
                  }}
                />
              </div>
            </div>
          </div>

          <div style={{ padding: 24 }}>
            {loading ? (
              <div style={{ padding: '80px 0' }}><Loader message="Loading community images..." /></div>
            ) : error ? (
              <ErrorBanner message={error} onRetry={fetchImages} />
            ) : filteredImages.length === 0 ? (
              <div style={{
                textAlign: 'center', padding: '80px 40px',
                color: '#9ca3af'
              }}>
                <i className="fas fa-camera-retro" style={{ fontSize: 48, marginBottom: 16, opacity: 0.3 }}></i>
                <p style={{ fontSize: 16, fontWeight: 600, color: '#6b7280', marginBottom: 4 }}>
                  {images.length === 0 ? 'No images yet' : 'No matching entries found'}
                </p>
                <p style={{ fontSize: 13 }}>
                  {images.length === 0
                    ? 'Add a wristshot image or review to showcase in The FYLEX World.'
                    : 'Try clearing the search box or switching tabs.'}
                </p>
                {images.length === 0 && (
                  <button
                    onClick={handleAdd}
                    style={{
                      marginTop: 20, padding: '10px 24px', background: '#6366f1',
                      color: '#fff', border: 'none', borderRadius: 10,
                      fontWeight: 600, fontSize: 13, cursor: 'pointer',
                      transition: 'all 0.2s'
                    }}
                  >
                    <i className="fas fa-plus" style={{ marginRight: 8 }}></i>Add Image
                  </button>
                )}
              </div>
            ) : (
              <div style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))',
                gap: 20
              }}>
                {filteredImages.map((img) => {
                  const resolvedUrl = getFileUrl(img.image);

                  return (
                    <div key={img.id} style={{
                      position: 'relative', borderRadius: 14, overflow: 'hidden',
                      border: '1px solid #e5e7eb', background: '#f9fafb',
                      display: 'flex', flexDirection: 'column',
                      transition: 'all 0.3s ease',
                      opacity: img.isActive ? 1 : 0.55,
                      boxShadow: '0 2px 8px rgba(0,0,0,0.04)',
                    }}
                    onMouseEnter={e => { e.currentTarget.style.transform = 'translateY(-4px)'; e.currentTarget.style.boxShadow = '0 12px 32px rgba(0,0,0,0.10)'; }}
                    onMouseLeave={e => { e.currentTarget.style.transform = 'translateY(0)'; e.currentTarget.style.boxShadow = '0 2px 8px rgba(0,0,0,0.04)'; }}
                    >
                      {/* Image */}
                      <div style={{ position: 'relative', paddingTop: '100%', background: '#18181b', overflow: 'hidden' }}>
                        <img
                          src={resolvedUrl}
                          alt={img.title || 'Community'}
                          style={{
                            position: 'absolute', top: 0, left: 0, width: '100%', height: '100%',
                            objectFit: 'cover',
                            transform: `rotate(${img.rotation || 0}deg) ${(img.rotation || 0) % 180 !== 0 ? 'scale(1.35)' : 'scale(1)'}`,
                            transition: 'transform 0.3s ease'
                          }}
                        />

                        {/* Overlay actions */}
                        <div style={{
                          position: 'absolute', inset: 0, zIndex: 3,
                          background: 'linear-gradient(to top, rgba(0,0,0,0.7) 0%, transparent 50%)',
                          opacity: 0, transition: 'opacity 0.25s', display: 'flex',
                          alignItems: 'flex-end', justifyContent: 'center',
                          padding: '0 8px 12px', gap: 6
                        }}
                        onMouseEnter={e => e.currentTarget.style.opacity = '1'}
                        onMouseLeave={e => e.currentTarget.style.opacity = '0'}
                        >
                          <button
                            onClick={(e) => handleRotateCard(e, img)}
                            title="Rotate 90°"
                            style={{
                              padding: '7px 10px', background: 'rgba(99,102,241,0.95)',
                              border: 'none', borderRadius: 8, cursor: 'pointer',
                              fontSize: 12, fontWeight: 600, color: '#fff',
                              display: 'flex', alignItems: 'center', gap: 4,
                              backdropFilter: 'blur(8px)'
                            }}
                          >
                            <i className="fas fa-redo"></i> Rotate
                          </button>
                          <button
                            onClick={() => handleEdit(img)}
                            style={{
                              padding: '7px 10px', background: 'rgba(255,255,255,0.95)',
                              border: 'none', borderRadius: 8, cursor: 'pointer',
                              fontSize: 12, fontWeight: 600, color: '#111',
                              display: 'flex', alignItems: 'center', gap: 4,
                              backdropFilter: 'blur(8px)'
                            }}
                          >
                            <i className="fas fa-edit"></i> Edit
                          </button>
                          <button
                            onClick={() => toggleStatus(img)}
                            style={{
                              padding: '7px 10px',
                              background: img.isActive ? 'rgba(245,158,11,0.9)' : 'rgba(16,185,129,0.9)',
                              border: 'none', borderRadius: 8, cursor: 'pointer',
                              fontSize: 12, fontWeight: 600, color: '#fff',
                              display: 'flex', alignItems: 'center', gap: 4
                            }}
                          >
                            <i className={`fas fa-eye${img.isActive ? '-slash' : ''}`}></i>
                          </button>
                          <button
                            onClick={() => setDeleteTarget(img)}
                            style={{
                              padding: '7px 10px', background: 'rgba(239,68,68,0.9)',
                              border: 'none', borderRadius: 8, cursor: 'pointer',
                              fontSize: 12, fontWeight: 600, color: '#fff',
                              display: 'flex', alignItems: 'center', gap: 4
                            }}
                          >
                            <i className="fas fa-trash-alt"></i>
                          </button>
                        </div>

                        {/* Rotation indicator pill */}
                        {Boolean(img.rotation) && (
                          <div style={{
                            position: 'absolute', top: 10, left: 10,
                            padding: '3px 8px', borderRadius: 20,
                            background: 'rgba(99,102,241,0.9)', color: '#fff',
                            fontSize: 10, fontWeight: 700, backdropFilter: 'blur(4px)'
                          }}>
                            {img.rotation}°
                          </div>
                        )}

                        {/* Status badge */}
                        <div style={{
                          position: 'absolute', top: 10, right: 10,
                          padding: '3px 10px', borderRadius: 20,
                          background: img.isActive ? 'rgba(16,185,129,0.9)' : 'rgba(107,114,128,0.9)',
                          color: '#fff', fontSize: 10, fontWeight: 700,
                          textTransform: 'uppercase', letterSpacing: '0.05em',
                          backdropFilter: 'blur(4px)'
                        }}>
                          {img.isActive ? 'Active' : 'Hidden'}
                        </div>

                        {/* Sort order badge */}
                        <div style={{
                          position: 'absolute', top: 10, left: 10,
                          width: 28, height: 28, borderRadius: 8,
                          background: 'rgba(0,0,0,0.5)', color: '#fff',
                          display: 'flex', alignItems: 'center', justifyContent: 'center',
                          fontSize: 11, fontWeight: 700, backdropFilter: 'blur(4px)'
                        }}>
                          {img.sortOrder ?? 0}
                        </div>

                        {/* Star rating badge */}
                        {Number(img.rating) > 0 && (
                          <div style={{
                            position: 'absolute', bottom: 10, left: 10, zIndex: 1, pointerEvents: 'none',
                            padding: '4px 9px', borderRadius: 20,
                            background: 'rgba(10,10,12,0.78)', color: '#fff',
                            fontSize: 11, fontWeight: 700, backdropFilter: 'blur(6px)',
                            border: '1px solid rgba(255,255,255,0.16)',
                            display: 'inline-flex', alignItems: 'center', gap: 4
                          }}>
                            <span style={{ color: '#fbbf24' }}>★</span>
                            <span>{Number(img.rating).toFixed(1)}</span>
                          </div>
                        )}

                        {img.submittedByCustomer && (
                          <div style={{
                            position: 'absolute', bottom: 10, right: 10, zIndex: 1, pointerEvents: 'none',
                            padding: '3px 8px', borderRadius: 20,
                            background: 'rgba(14,165,233,0.9)', color: '#fff',
                            fontSize: 10, fontWeight: 700, backdropFilter: 'blur(4px)'
                          }}>
                            User Review
                          </div>
                        )}
                      </div>

                      {/* Title & Testimonial summary bar */}
                      <div style={{
                        padding: '10px 14px', borderTop: '1px solid #f3f4f6',
                        display: 'flex', flexDirection: 'column', gap: 4, flex: 1
                      }}>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                          <span style={{
                            display: 'inline-block',
                            padding: '2px 8px',
                            borderRadius: 999,
                            background: img.product?.name ? '#eef2ff' : '#f1f5f9',
                            color: img.product?.name ? '#4338ca' : '#475569',
                            fontSize: 10,
                            fontWeight: 700,
                            letterSpacing: '0.03em',
                          }}>
                            {img.product?.name || 'Home / General'}
                          </span>
                        </div>
                        {img.title && (
                          <div style={{
                            fontSize: 13, fontWeight: 600, color: '#374151',
                            whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis'
                          }}>
                            {img.title}
                          </div>
                        )}
                        {img.testimonial && (
                          <div style={{
                            fontSize: 12, color: '#4b5563', fontStyle: 'italic',
                            display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical',
                            overflow: 'hidden', lineHeight: 1.35
                          }}>
                            &ldquo;{img.testimonial}&rdquo;
                          </div>
                        )}
                        {(img.authorName || img.authorSubtitle) && (
                          <div style={{
                            fontSize: 11, color: '#6b7280', fontWeight: 500,
                            whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis'
                          }}>
                            {[img.authorName, img.authorSubtitle].filter(Boolean).join(' • ')}
                          </div>
                        )}
                      </div>

                      {/* Always-accessible card footer actions */}
                      <div style={{
                        padding: '8px 12px',
                        borderTop: '1px solid #eef2f7',
                        background: '#ffffff',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 6,
                      }}>
                        <button
                          type="button"
                          onClick={() => handleEdit(img)}
                          style={{
                            flex: 1,
                            padding: '6px 8px',
                            borderRadius: 7,
                            border: '1px solid #e2e8f0',
                            background: '#f8fafc',
                            color: '#1e293b',
                            fontSize: 11,
                            fontWeight: 600,
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: 5,
                          }}
                        >
                          <i className="fas fa-edit"></i> Edit Text / Photo
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleStatus(img)}
                          title={img.isActive ? 'Hide from website' : 'Show on website'}
                          style={{
                            padding: '6px 9px',
                            borderRadius: 7,
                            border: 'none',
                            background: img.isActive ? '#fef3c7' : '#d1fae5',
                            color: img.isActive ? '#b45309' : '#047857',
                            fontSize: 11,
                            fontWeight: 600,
                            cursor: 'pointer',
                          }}
                        >
                          <i className={`fas fa-eye${img.isActive ? '-slash' : ''}`}></i>
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(img)}
                          title="Delete entry"
                          style={{
                            padding: '6px 9px',
                            borderRadius: 7,
                            border: 'none',
                            background: '#fee2e2',
                            color: '#b91c1c',
                            fontSize: 11,
                            fontWeight: 600,
                            cursor: 'pointer',
                          }}
                        >
                          <i className="fas fa-trash-alt"></i>
                        </button>
                      </div>
                    </div>
                  );
                })}

                {/* Add new card */}
                <div
                  onClick={handleAdd}
                  style={{
                    borderRadius: 14, border: '2px dashed #d1d5db',
                    display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
                    minHeight: 220, cursor: 'pointer', background: '#fafafa',
                    transition: 'all 0.2s', color: '#9ca3af'
                  }}
                  onMouseEnter={e => { e.currentTarget.style.borderColor = '#6366f1'; e.currentTarget.style.color = '#6366f1'; e.currentTarget.style.background = '#f5f3ff'; }}
                  onMouseLeave={e => { e.currentTarget.style.borderColor = '#d1d5db'; e.currentTarget.style.color = '#9ca3af'; e.currentTarget.style.background = '#fafafa'; }}
                >
                  <div style={{
                    width: 44, height: 44, borderRadius: '50%',
                    background: '#e0e7ff', color: '#6366f1',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    fontSize: 18, marginBottom: 8
                  }}>
                    <i className="fas fa-plus"></i>
                  </div>
                  <span style={{ fontSize: 13, fontWeight: 600 }}>Add Image</span>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Modal Create/Edit */}
        <AdminModal
          isOpen={showModal}
          onClose={() => setShowModal(false)}
          title={formData.id ? 'Edit Community Image' : 'Add Community Image'}
          maxWidth={600}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            {/* Image Upload/Replace/Preview */}
            <div>
              <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                <label style={{ fontSize: 13, fontWeight: 600, color: '#374151', margin: 0 }}>
                  Watch Photo *
                </label>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <input
                    ref={modalFileInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/avif"
                    onChange={handleFileChange}
                    style={{ display: 'none' }}
                  />
                  <button
                    type="button"
                    onClick={() => modalFileInputRef.current?.click()}
                    style={{
                      padding: '5px 10px', background: '#ecfdf5', color: '#047857',
                      border: '1px solid #a7f3d0', borderRadius: 6, fontSize: 12, fontWeight: 600,
                      cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 4
                    }}
                  >
                    <i className="fas fa-upload"></i> {formData.image || imagePreview ? 'Upload Replacement' : 'Upload Photo'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsPickerOpen(true)}
                    style={{
                      padding: '5px 10px', background: '#f1f5f9', color: '#334155',
                      border: '1px solid #cbd5e1', borderRadius: 6, fontSize: 12, fontWeight: 600,
                      cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 4
                    }}
                  >
                    <i className="fas fa-folder-open"></i> Media Library
                  </button>
                  {(formData.image || imagePreview) && (
                    <button
                      type="button"
                      onClick={() => setFormData(prev => ({ ...prev, rotation: ((prev.rotation || 0) + 90) % 360 }))}
                      style={{
                        padding: '5px 10px', background: '#e0e7ff', color: '#4338ca',
                        border: 'none', borderRadius: 6, fontSize: 12, fontWeight: 600,
                        cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 4
                      }}
                    >
                      <i className="fas fa-redo"></i> {formData.rotation || 0}°
                    </button>
                  )}
                </div>
              </div>
              <div
                onClick={() => modalFileInputRef.current?.click()}
                style={{
                  position: 'relative', width: '100%', height: 200,
                  borderRadius: 12, border: '2px dashed #cbd5e1',
                  overflow: 'hidden', background: '#f9fafb',
                  display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer'
                }}
              >
                {imagePreview || formData.image ? (
                  <>
                    <img
                      src={imagePreview || getFileUrl(formData.image)}
                      alt="Preview"
                      style={{
                        width: '100%', height: '100%', objectFit: 'cover',
                        transform: `rotate(${formData.rotation || 0}deg) ${(formData.rotation || 0) % 180 !== 0 ? 'scale(1.35)' : 'scale(1)'}`,
                        transition: 'transform 0.3s ease'
                      }}
                    />
                    <div style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.45)', opacity: 0, transition: '0.2s', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', fontWeight: 700, fontSize: 13 }} className="hover:opacity-100 opacity-hover">
                      <i className="fas fa-camera mr-2"></i> Click to Replace Photo
                    </div>
                  </>
                ) : (
                  <div style={{ textAlign: 'center', color: '#475569' }}>
                    <i className="fas fa-cloud-upload-alt" style={{ fontSize: 32, marginBottom: 8, color: '#6366f1' }}></i>
                    <p style={{ fontSize: 13, fontWeight: 700, margin: 0 }}>Click to upload a watch photo</p>
                    <p style={{ fontSize: 11, color: '#64748b', marginTop: 4 }}>Or choose from Media Library above</p>
                  </div>
                )}
              </div>
            </div>

            {/* Assigned Watch */}
            <div>
              <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: '#374151', marginBottom: 6 }}>
                Watch / Page Assignment
              </label>
              <select
                value={formData.productId}
                onChange={e => setFormData({ ...formData, productId: e.target.value })}
                style={{
                  width: '100%', padding: '10px 14px', borderRadius: 8,
                  border: '1px solid #d1d5db', fontSize: 14, outline: 'none', background: '#fff'
                }}
              >
                <option value="">General (Show on Homepage only)</option>
                {products.map((p) => (
                  <option key={p.id} value={String(p.id)}>
                    {p.name} (Shows on Homepage + {p.name} page)
                  </option>
                ))}
              </select>
            </div>

            {/* Title */}
            <div>
              <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: '#374151', marginBottom: 6 }}>
                Title / Caption
              </label>
              <input
                type="text"
                value={formData.title}
                onChange={e => setFormData({ ...formData, title: e.target.value })}
                placeholder="e.g. #FylexTimepiece in Tokyo"
                style={{
                  width: '100%', padding: '10px 14px', borderRadius: 8,
                  border: '1px solid #d1d5db', fontSize: 14, outline: 'none'
                }}
              />
            </div>

            {/* Testimonial & Star Rating (Hover Card) */}
            <div style={{
              padding: 14,
              borderRadius: 10,
              background: '#f8fafc',
              border: '1px solid #e2e8f0',
              display: 'flex',
              flexDirection: 'column',
              gap: 12
            }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                  Hover Testimonial &amp; Rating (Optional)
                </div>
                {(formData.authorName || formData.authorSubtitle || formData.rating !== '' || formData.testimonial) && (
                  <button
                    type="button"
                    onClick={() => setFormData(prev => ({ ...prev, authorName: '', authorSubtitle: '', rating: '', testimonial: '' }))}
                    style={{
                      padding: '3px 9px',
                      borderRadius: 6,
                      border: '1px solid #fecaca',
                      background: '#fef2f2',
                      color: '#b91c1c',
                      fontSize: 11,
                      fontWeight: 600,
                      cursor: 'pointer'
                    }}
                  >
                    Clear Text &amp; Rating
                  </button>
                )}
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 120px', gap: 12 }}>
                <div>
                  <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: '#374151', marginBottom: 4 }}>
                    Customer Name
                  </label>
                  <input
                    type="text"
                    value={formData.authorName}
                    onChange={e => setFormData({ ...formData, authorName: e.target.value })}
                    placeholder="e.g. Aarav Mehta"
                    style={{
                      width: '100%', padding: '9px 12px', borderRadius: 8,
                      border: '1px solid #d1d5db', fontSize: 13, outline: 'none', background: '#fff'
                    }}
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: '#374151', marginBottom: 4 }}>
                    Star Rating (0–5)
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="5"
                    step="0.1"
                    value={formData.rating}
                    onChange={e => setFormData({ ...formData, rating: e.target.value })}
                    placeholder="e.g. 4.8"
                    style={{
                      width: '100%', padding: '9px 12px', borderRadius: 8,
                      border: '1px solid #d1d5db', fontSize: 13, outline: 'none', background: '#fff'
                    }}
                  />
                </div>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: '#374151', marginBottom: 4 }}>
                  Watch / Subtitle
                </label>
                <input
                  type="text"
                  value={formData.authorSubtitle}
                  onChange={e => setFormData({ ...formData, authorSubtitle: e.target.value })}
                  placeholder="e.g. Genesis Midnight • Mumbai"
                  style={{
                    width: '100%', padding: '9px 12px', borderRadius: 8,
                    border: '1px solid #d1d5db', fontSize: 13, outline: 'none', background: '#fff'
                  }}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: '#374151', marginBottom: 4 }}>
                  Testimonial Text (Shown on Hover)
                </label>
                <textarea
                  rows={3}
                  value={formData.testimonial}
                  onChange={e => setFormData({ ...formData, testimonial: e.target.value })}
                  placeholder="What the customer wrote about their watch..."
                  style={{
                    width: '100%', padding: '9px 12px', borderRadius: 8,
                    border: '1px solid #d1d5db', fontSize: 13, outline: 'none', background: '#fff', resize: 'vertical'
                  }}
                />
              </div>
            </div>

            {/* Sort Order & Active Toggle */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
              <div>
                <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: '#374151', marginBottom: 6 }}>
                  Sort Order
                </label>
                <input
                  type="number"
                  value={formData.sortOrder}
                  onChange={e => setFormData({ ...formData, sortOrder: e.target.value })}
                  style={{
                    width: '100%', padding: '10px 14px', borderRadius: 8,
                    border: '1px solid #d1d5db', fontSize: 14, outline: 'none'
                  }}
                />
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
                <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: '#374151', marginBottom: 6 }}>
                  Visibility
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={formData.isActive}
                    onChange={e => setFormData({ ...formData, isActive: e.target.checked })}
                    style={{ width: 18, height: 18, accentColor: '#6366f1' }}
                  />
                  <span style={{ fontSize: 14, color: '#374151', fontWeight: 500 }}>Active (Visible)</span>
                </label>
              </div>
            </div>

            {/* Actions */}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 12, marginTop: 8 }}>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                style={{
                  padding: '10px 20px', background: '#f3f4f6', color: '#374151',
                  border: 'none', borderRadius: 8, fontWeight: 600, fontSize: 13, cursor: 'pointer'
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSave}
                disabled={saving}
                style={{
                  padding: '10px 24px', background: '#6366f1', color: '#fff',
                  border: 'none', borderRadius: 8, fontWeight: 600, fontSize: 13, cursor: 'pointer',
                  opacity: saving ? 0.7 : 1
                }}
              >
                {saving ? 'Saving...' : (formData.id ? 'Update Image' : 'Add Image')}
              </button>
            </div>
          </div>
        </AdminModal>

        <ConfirmModal
          isOpen={!!deleteTarget}
          onClose={() => setDeleteTarget(null)}
          onConfirm={handleDelete}
          title="Delete Image"
          message={`Are you sure you want to delete this entry${deleteTarget?.authorName ? ` by "${deleteTarget.authorName}"` : ''}? This action cannot be undone.`}
          confirmLabel="Delete"
          danger
          loading={deleting}
        />

        <MediaPickerModal
          isOpen={isPickerOpen}
          onClose={() => setIsPickerOpen(false)}
          onSelect={handleMediaSelect}
          multiple={false}
        />
      </div>
    </div>
  );
};

export default CommunityPage;
