import { Injectable, BadRequestException } from '@nestjs/common';
import * as fs from 'fs';
import { PrismaService } from '../../prisma/prisma.service';
import { MediaService } from '../media/media.service';
import { MediaOptimizationService } from '../media/optimization/media-optimization.service';

@Injectable()
export class CmsService {
  constructor(
    private prisma: PrismaService,
    private mediaService: MediaService,
    private mediaOptimizationService: MediaOptimizationService,
  ) {}

  private parseJson(value: any, defaultValue: any = null): any {
    if (!value || typeof value !== 'string') return value || defaultValue;
    try {
      return JSON.parse(value);
    } catch (e) {
      return defaultValue;
    }
  }

  // Fetch active banners filtered by position
  async getBanners(position?: string) {
    const where: any = { isActive: true };
    if (position) where.position = position;

    return this.prisma.banner.findMany({
      where,
      orderBy: { sortOrder: 'asc' },
    });
  }

  // Fetch active popups
  async getActivePopups() {
    const now = new Date();
    const popups = await this.prisma.popup.findMany({
      where: {
        isActive: true,
        OR: [
          { startsAt: null },
          { startsAt: { lte: now } }
        ],
        AND: [
          { OR: [ { endsAt: null }, { endsAt: { gte: now } } ] }
        ]
      },
    });
    return popups.map(p => ({
      ...p,
      data: this.parseJson((p as any).data, {}),
      displayRules: this.parseJson((p as any).displayRules, {})
    }));
  }

  // Admin Methods
  async getAllPages() {
    const pages = await this.prisma.page.findMany({
      orderBy: { updatedAt: 'desc' }
    });
    return { success: true, data: pages };
  }

  async createPage(data: any) {
    const page = await this.prisma.page.create({ data });
    return { success: true, data: page };
  }

  async updatePage(id: number, data: any) {
    const page = await this.prisma.page.update({ where: { id }, data });
    return { success: true, data: page };
  }

  async deletePage(id: number) {
    await this.prisma.page.delete({ where: { id } });
    return { success: true };
  }

  // Fetch static page by slug
  async getPageBySlug(slug: string) {
    return this.prisma.page.findUnique({
      where: { slug },
    });
  }

  // Banners
  async getAllBanners() {
    const banners = await this.prisma.banner.findMany({
      orderBy: { sortOrder: 'asc' }
    });
    return { success: true, data: banners };
  }

  async createBanner(data: any) {
    const banner = await this.prisma.banner.create({
        data: {
            name: data.name || data.title || 'Untitled Banner',
            title: data.title,
            subtitle: data.subtitle,
            content: data.content,
            image: data.image,
            link: data.link,
            textColor: data.textColor,
            type: data.type || data.position || 'image',
            position: data.position || data.type || 'main',
            sortOrder: Number(data.sortOrder) || 0,
            isActive: data.isActive !== undefined ? data.isActive : (data.status ? (data.status === 'active' || data.status === 'true') : true),
        }
    });
    return { success: true, data: banner };
  }

  async updateBanner(id: number, data: any) {
    const updateData: any = {};
    if (data.name !== undefined) updateData.name = data.name;
    if (data.title !== undefined) updateData.title = data.title;
    if (data.subtitle !== undefined) updateData.subtitle = data.subtitle;
    if (data.content !== undefined) updateData.content = data.content;
    if (data.image !== undefined) updateData.image = data.image;
    if (data.link !== undefined) updateData.link = data.link;
    if (data.textColor !== undefined) updateData.textColor = data.textColor;
    if (data.type !== undefined) updateData.type = data.type;
    if (data.position !== undefined) updateData.position = data.position;
    if (data.sortOrder !== undefined) updateData.sortOrder = Number(data.sortOrder);
    if (data.isActive !== undefined) {
      updateData.isActive = data.isActive;
    } else if (data.status !== undefined) {
      updateData.isActive = data.status === 'active' || data.status === 'true' || data.status === true;
    }

    const banner = await this.prisma.banner.update({
      where: { id: Number(id) },
      data: updateData,
    });
    return { success: true, data: banner };
  }

  async deleteBanner(id: number) {
    await this.prisma.banner.delete({ where: { id } });
    return { success: true };
  }

  // Testimonials
  async getTestimonials() {
    const testimonials = await this.prisma.testimonial.findMany({
      orderBy: { sortOrder: 'asc' },
    });
    return { success: true, data: testimonials };
  }

  async createTestimonial(data: any) {
    const testimonial = await this.prisma.testimonial.create({
      data: {
        name: data.name,
        designation: data.designation,
        message: data.message || data.content,
        rating: Number(data.rating) || 5,
        isActive: data.isActive ?? true,
        image: data.image,
      },
    });
    return { success: true, data: testimonial };
  }

  async updateTestimonial(id: number, data: any) {
    const testimonial = await this.prisma.testimonial.update({
      where: { id },
      data: {
        name: data.name,
        designation: data.designation,
        message: data.message || data.content,
        rating: data.rating ? Number(data.rating) : undefined,
        isActive: data.isActive,
        image: data.image,
      },
    });
    return { success: true, data: testimonial };
  }

  async deleteTestimonial(id: number | number) {
    const tId = Number(id);
    await this.prisma.testimonial.delete({
      where: { id: tId },
    });
    return { success: true };
  }

  // Home Page Sections
  async getHomeSections() {
    const list = await this.prisma.homeSection.findMany({
      orderBy: { sortOrder: 'asc' },
    });
    // Frontend expects 'name' for 'title', 'status' for 'isActive', and 'order' for 'sortOrder'
    const mapped = list.map(s => ({
        ...s,
        content: this.parseJson(s.content),
        name: s.title,
        status: s.isActive,
        order: s.sortOrder
    }));
    return { success: true, data: mapped };
  }

  async createHomeSection(data: any) {
    const section = await this.prisma.homeSection.create({
      data: {
        title: data.name,
        type: data.type || 'products',
        sortOrder: Number(data.order) || 0,
        isActive: data.status ?? true,
      },
    });
    return { success: true, data: { ...section, name: section.title, status: section.isActive, order: section.sortOrder } };
  }

  async updateHomeSection(id: number | number, data: any) {
    const sId = Number(id);
    const updateData: any = {};
    if (data.name !== undefined) updateData.title = data.name;
    if (data.type !== undefined) updateData.type = data.type;
    if (data.order !== undefined) updateData.sortOrder = Number(data.order);
    if (data.status !== undefined) updateData.isActive = data.status === true || data.status === 'true';

    const section = await this.prisma.homeSection.update({
      where: { id: sId },
      data: updateData,
    });
    return { success: true, data: { ...section, name: section.title, status: section.isActive, order: section.sortOrder } };
  }

  async deleteHomeSection(id: number | number) {
    const sId = Number(id);
    await this.prisma.homeSection.delete({
      where: { id: sId },
    });
    return { success: true };
  }

  private normalizeOptionalText(value: any): string | null {
    if (value === undefined || value === null) return null;
    const trimmed = String(value).trim();
    return trimmed.length > 0 ? trimmed : null;
  }

  private parseOptionalRating(value: any): number | null {
    if (value === undefined || value === null || value === '') return null;
    const num = Number(value);
    if (!Number.isFinite(num) || num <= 0) return null;
    const clamped = Math.min(5, Math.max(0.1, num));
    return Math.round(clamped * 10) / 10;
  }

  private parseOptionalProductId(value: any): number | null {
    if (value === undefined || value === null || value === '' || value === 'null') return null;
    const num = Number(value);
    if (!Number.isInteger(num) || num <= 0) return null;
    return num;
  }

  private async resolveExistingProduct(productId: number | null) {
    if (!productId) return null;
    const product = await this.prisma.product.findUnique({
      where: { id: productId },
      select: { id: true, name: true, slug: true },
    });
    if (!product) {
      throw new BadRequestException('Selected watch was not found.');
    }
    return product;
  }

  // Community Images (Atelier Chronicles)
  async getCommunityImages(productId?: string | number) {
    const where: any = { isActive: true };
    const pid = this.parseOptionalProductId(productId);
    if (pid) {
      where.productId = pid;
    }
    const images = await this.prisma.communityImage.findMany({
      where,
      include: { product: { select: { id: true, name: true, slug: true } } },
      orderBy: [{ sortOrder: 'asc' }, { id: 'desc' }],
    });
    return { success: true, data: images };
  }

  async getAllCommunityImages() {
    const images = await this.prisma.communityImage.findMany({
      include: { product: { select: { id: true, name: true, slug: true } } },
      orderBy: [{ sortOrder: 'asc' }, { id: 'desc' }],
    });
    return { success: true, data: images };
  }

  /** Accepts a public customer review + wristshot upload from the homepage or watch page gallery. */
  async submitPublicCommunityReview(data: any, file?: Express.Multer.File) {
    const cleanupUploadedFile = () => {
      if (file?.path && fs.existsSync(file.path)) {
        try {
          fs.unlinkSync(file.path);
        } catch {}
      }
    };

    if (!file) {
      throw new BadRequestException('Please upload a photo of your timepiece.');
    }

    const authorName = this.normalizeOptionalText(data?.authorName);
    const authorSubtitle = this.normalizeOptionalText(data?.authorSubtitle);
    const testimonial = this.normalizeOptionalText(data?.testimonial);

    if (!authorName || authorName.length < 2) {
      cleanupUploadedFile();
      throw new BadRequestException('Please enter your name (at least 2 characters).');
    }
    if (!testimonial || testimonial.length < 5) {
      cleanupUploadedFile();
      throw new BadRequestException('Please write a short review (at least 5 characters).');
    }

    const rawProductId = this.parseOptionalProductId(data?.productId);
    let productRecord: { id: number; name: string; slug: string } | null = null;
    try {
      productRecord = await this.resolveExistingProduct(rawProductId);
    } catch (err) {
      cleanupUploadedFile();
      throw err;
    }

    const parsedRating = this.parseOptionalRating(data?.rating) ?? 5;

    let imageUrl = `/uploads/${file.filename}`;
    try {
      const savedMedia = await this.mediaService.saveUploadedFile(file, '/community-reviews');
      if (savedMedia?.data?.id) {
        try {
          const optimized = await this.mediaOptimizationService.optimizeMediaAsset(
            savedMedia.data.id,
            'webp',
            82,
            'mobile',
          );
          if (optimized?.data?.variant?.filePath) {
            imageUrl = optimized.data.variant.filePath;
          }
        } catch {
          // Non-fatal: fall back to the saved original file if image optimization is skipped
        }
      }
    } catch (err) {
      cleanupUploadedFile();
      throw err;
    }

    const labelPart = authorSubtitle || productRecord?.name || '';
    const created = await this.prisma.communityImage.create({
      data: {
        productId: productRecord ? productRecord.id : null,
        title: labelPart ? `${authorName.slice(0, 60)} • ${labelPart.slice(0, 60)}` : authorName.slice(0, 80),
        image: imageUrl,
        rating: parsedRating,
        authorName: authorName.slice(0, 80),
        authorSubtitle: authorSubtitle ? authorSubtitle.slice(0, 80) : productRecord?.name ? productRecord.name.slice(0, 80) : null,
        testimonial: testimonial.slice(0, 400),
        submittedByCustomer: true,
        sortOrder: 0,
        isActive: true,
        rotation: 0,
      },
      include: { product: { select: { id: true, name: true, slug: true } } },
    });

    return { success: true, data: created };
  }

  async createCommunityImage(data: any) {
    const pid = this.parseOptionalProductId(data.productId);
    await this.resolveExistingProduct(pid);

    const image = await this.prisma.communityImage.create({
      data: {
        productId: pid,
        title: this.normalizeOptionalText(data.title),
        image: data.image,
        rating: this.parseOptionalRating(data.rating),
        authorName: this.normalizeOptionalText(data.authorName),
        authorSubtitle: this.normalizeOptionalText(data.authorSubtitle),
        testimonial: this.normalizeOptionalText(data.testimonial),
        sortOrder: Number(data.sortOrder) || 0,
        isActive: data.isActive !== undefined ? data.isActive : true,
        rotation: data.rotation !== undefined ? Number(data.rotation) : 0,
      },
      include: { product: { select: { id: true, name: true, slug: true } } },
    });
    return { success: true, data: image };
  }

  async updateCommunityImage(id: number, data: any) {
    const updateData: any = {};
    if (data.productId !== undefined) {
      const pid = this.parseOptionalProductId(data.productId);
      await this.resolveExistingProduct(pid);
      updateData.productId = pid;
    }
    if (data.title !== undefined) updateData.title = this.normalizeOptionalText(data.title);
    if (data.image !== undefined) updateData.image = data.image;
    if (data.rating !== undefined) updateData.rating = this.parseOptionalRating(data.rating);
    if (data.authorName !== undefined) updateData.authorName = this.normalizeOptionalText(data.authorName);
    if (data.authorSubtitle !== undefined) updateData.authorSubtitle = this.normalizeOptionalText(data.authorSubtitle);
    if (data.testimonial !== undefined) updateData.testimonial = this.normalizeOptionalText(data.testimonial);
    if (data.sortOrder !== undefined) updateData.sortOrder = Number(data.sortOrder);
    if (data.isActive !== undefined) updateData.isActive = data.isActive === true || data.isActive === 'true';
    if (data.rotation !== undefined) updateData.rotation = Number(data.rotation);

    const image = await this.prisma.communityImage.update({
      where: { id: Number(id) },
      data: updateData,
      include: { product: { select: { id: true, name: true, slug: true } } },
    });
    return { success: true, data: image };
  }

  async deleteCommunityImage(id: number) {
    await this.prisma.communityImage.delete({ where: { id: Number(id) } });
    return { success: true };
  }
}


