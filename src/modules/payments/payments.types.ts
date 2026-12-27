import type { ObjectId } from "mongodb";

export type PaymentStatus = "pending" | "succeeded" | "failed";

export interface PaymentDocument {
  _id: ObjectId;
  orderId: ObjectId;
  buyerId: string;
  provider: "stripe";
  stripeSessionId: string;
  stripePaymentIntentId?: string;
  amount: number;
  currency: "BDT";
  status: PaymentStatus;
  lastProcessedEventId?: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface PaymentResponse {
  id: string;
  orderId: string;
  buyerId: string;
  stripeSessionId: string;
  stripePaymentIntentId?: string;
  amount: number;
  currency: "BDT";
  status: PaymentStatus;
  createdAt: Date;
  updatedAt: Date;
}
