import type { PublicProductResponse } from "../products/products.types.ts";

export interface AiProductCandidate {
  productId: string;
  title: string;
  description: string;
  category: string | null;
  tags: string[];
  price: number;
  discountPrice?: number;
  currency: "BDT";
  averageRating: number;
  reviewCount: number;
}

export interface AiRankedProduct {
  productId: string;
  reason: string;
}

export interface AiRecommendationItem {
  productId: string;
  reason: string;
  product: PublicProductResponse;
}

export interface AiRecommendationsResult {
  message: string;
  recommendations: AiRecommendationItem[];
}
