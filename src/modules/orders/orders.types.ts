import type { ObjectId } from "mongodb";

export type OrderStatus = "pending" | "paid" | "failed" | "cancelled";

export interface OrderDocument {
  _id: ObjectId;
  buyerId: string;
  totalAmount: number;
  currency: "BDT";
  status: OrderStatus;
  stripeSessionId?: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface OrderItemDocument {
  _id: ObjectId;
  orderId: ObjectId;
  productId: ObjectId;
  sellerId: string;
  productTitleSnapshot: string;
  priceSnapshot: number;
  platformFeeSnapshot: number;
  sellerEarningsSnapshot: number;
  createdAt: Date;
}

export interface OrderItemResponse {
  id: string;
  orderId: string;
  productId: string;
  sellerId: string;
  productTitleSnapshot: string;
  priceSnapshot: number;
  platformFeeSnapshot: number;
  sellerEarningsSnapshot: number;
  createdAt: Date;
}

export interface OrderResponse {
  id: string;
  buyerId: string;
  totalAmount: number;
  currency: "BDT";
  status: OrderStatus;
  stripeSessionId?: string;
  createdAt: Date;
  updatedAt: Date;
  items: OrderItemResponse[];
}
