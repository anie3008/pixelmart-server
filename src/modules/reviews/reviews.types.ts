import type { ObjectId } from "mongodb";

export interface ReviewDocument {
  _id: ObjectId;
  productId: ObjectId;
  buyerId: string;
  rating: number;
  comment: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface ReviewResponse {
  id: string;
  productId: string;
  rating: number;
  comment: string;
  reviewerName: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface ProductReviewsResponse {
  averageRating: number;
  reviewCount: number;
  reviews: ReviewResponse[];
}
