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
