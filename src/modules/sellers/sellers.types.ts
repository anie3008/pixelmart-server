import type { ObjectId } from "mongodb";

export type SellerApplicationStatus = "pending" | "approved" | "rejected";

export interface SellerApplicationDocument {
  _id: ObjectId;
  userId: string;
  storeName: string;
  storeDescription: string;
  contactInfo: string;
  status: SellerApplicationStatus;
  reviewedBy?: string;
  reviewNote?: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface SellerApplicationResponse {
  id: string;
  userId: string;
  storeName: string;
  storeDescription: string;
  contactInfo: string;
  status: SellerApplicationStatus;
  reviewedBy?: string;
  reviewNote?: string;
  createdAt: Date;
  updatedAt: Date;
}
