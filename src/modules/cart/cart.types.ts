import type { ObjectId } from "mongodb";

export interface CartItem {
  productId: ObjectId;
  addedAt: Date;
}

export interface CartDocument {
  _id: ObjectId;
  buyerId: string;
  items: CartItem[];
  createdAt: Date;
  updatedAt: Date;
}

export interface CartProductSummary {
  id: string;
  title: string;
  slug: string;
  thumbnail: { url: string; name: string };
  price: number;
  discountPrice?: number;
  currency: "BDT";
  category: { id: string; name: string; slug: string } | null;
  seller: { storeName: string } | null;
  isAvailable: boolean;
}

export interface CartItemResponse {
  productId: string;
  addedAt: Date;
  product: CartProductSummary | null;
}

export interface CartResponse {
  id: string | null;
  buyerId: string;
  items: CartItemResponse[];
  createdAt: Date;
  updatedAt: Date;
}
