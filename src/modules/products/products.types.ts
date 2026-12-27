import type { ObjectId } from "mongodb";

export type ProductStatus = "pending" | "approved" | "rejected";

export interface ProductImageAsset {
  key: string;
  url: string;
  name: string;
}

export interface ProductFileAsset {
  key: string;
  originalName: string;
  size: number;
  mimeType: string;
}

export interface ProductImageResponse {
  url: string;
  name: string;
}

export interface ProductFileResponse {
  originalName: string;
  size: number;
  mimeType: string;
}

export interface ProductDocument {
  _id: ObjectId;
  sellerId: string;
  title: string;
  slug: string;
  description: string;
  categoryId: ObjectId;
  tags: string[];
  price: number;
  discountPrice?: number;
  currency: "BDT";
  thumbnail: ProductImageAsset;
  previewImages: ProductImageAsset[];
  files: ProductFileAsset[];
  status: ProductStatus;
  rejectionReason?: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface ProductResponse {
  id: string;
  sellerId: string;
  title: string;
  slug: string;
  description: string;
  categoryId: string;
  tags: string[];
  price: number;
  discountPrice?: number;
  currency: "BDT";
  thumbnail: ProductImageResponse;
  previewImages: ProductImageResponse[];
  files: ProductFileResponse[];
  status: ProductStatus;
  rejectionReason?: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface PublicProductCategory {
  id: string;
  name: string;
  slug: string;
}

export interface PublicProductSeller {
  storeName: string;
}

export interface PublicProductResponse {
  id: string;
  title: string;
  slug: string;
  description: string;
  price: number;
  discountPrice?: number;
  currency: "BDT";
  category: PublicProductCategory | null;
  tags: string[];
  thumbnail: ProductImageResponse;
  previewImages: ProductImageResponse[];
  files: ProductFileResponse[];
  seller: PublicProductSeller | null;
  averageRating: number;
  reviewCount: number;
  createdAt: Date;
  updatedAt: Date;
}
