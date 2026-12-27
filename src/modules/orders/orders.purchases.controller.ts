import type { Request, Response } from "express";
import { ObjectId } from "mongodb";
import { streamPrivateProductFile } from "../../lib/cloudinaryUpload.ts";
import { HttpError } from "../../lib/httpError.ts";
import {
  ensureOrderIndexes,
  ensureProductIndexes,
  orderItemsCollection,
  ordersCollection,
  productsCollection,
} from "../../db/collections.ts";

const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 50;

function parsePositiveIntQuery(
  value: unknown,
  fieldName: string,
  defaultValue: number,
  min: number,
  max: number,
): number {
  if (value === undefined || value === null || value === "") {
    return defaultValue;
  }
  if (typeof value !== "string" || !/^\d+$/.test(value.trim())) {
    throw new HttpError(400, `${fieldName} must be a positive integer.`);
  }
  const parsed = Number(value.trim());
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new HttpError(400, `${fieldName} must be between ${min} and ${max}.`);
  }
  return parsed;
}

function parseObjectIdParam(value: unknown, fieldName: string): ObjectId {
  if (typeof value !== "string" || !/^[0-9a-fA-F]{24}$/.test(value)) {
    throw new HttpError(400, `Invalid ${fieldName}.`);
  }
  return new ObjectId(value);
}

function parseFileIndex(value: unknown): number {
  if (typeof value !== "string" || !/^\d+$/.test(value)) {
    throw new HttpError(400, "Invalid file index.");
  }
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new HttpError(400, "Invalid file index.");
  }
  return parsed;
}

export async function listMyPurchases(req: Request, res: Response): Promise<void> {
  await ensureOrderIndexes();
  await ensureProductIndexes();

  const user = req.user;
  if (!user) {
    throw new HttpError(401, "Authentication required.");
  }

  const page = parsePositiveIntQuery(req.query.page, "page", DEFAULT_PAGE, 1, 100000);
  const limit = parsePositiveIntQuery(req.query.limit, "limit", DEFAULT_LIMIT, 1, MAX_LIMIT);
  const skip = (page - 1) * limit;

  const orders = ordersCollection();
  const [paidOrders, total] = await Promise.all([
    orders
      .find({ buyerId: user.id, status: "paid" })
      .sort({ createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(limit)
      .toArray(),
    orders.countDocuments({ buyerId: user.id, status: "paid" }),
  ]);

  const orderIds = paidOrders.map((order) => order._id);
  const items = orderIds.length > 0
    ? await orderItemsCollection().find({ orderId: { $in: orderIds } }).sort({ createdAt: 1, _id: 1 }).toArray()
    : [];

  const productIds = [...new Set(items.map((item) => item.productId.toString()))].map((id) => new ObjectId(id));
  const products = productIds.length > 0
    ? await productsCollection()
        .find(
          { _id: { $in: productIds } },
          { projection: { _id: 1, title: 1, slug: 1, thumbnail: 1, files: 1 } },
        )
        .toArray()
    : [];
  const productById = new Map(products.map((product) => [product._id.toString(), product]));

  const itemsByOrderId = new Map<string, typeof items>();
  for (const item of items) {
    const key = item.orderId.toString();
    const existing = itemsByOrderId.get(key) ?? [];
    existing.push(item);
    itemsByOrderId.set(key, existing);
  }

  const data = paidOrders.map((order) => {
    const orderItems = itemsByOrderId.get(order._id.toString()) ?? [];
    return {
      orderId: order._id.toString(),
      totalAmount: order.totalAmount,
      currency: order.currency,
      purchasedAt: order.updatedAt ?? order.createdAt,
      items: orderItems.map((item) => {
        const product = productById.get(item.productId.toString());
        const files = (product?.files ?? []).map((file, index) => ({
          fileIndex: index,
          name: file.originalName,
          size: file.size,
          mimeType: file.mimeType,
        }));

        return {
          orderItemId: item._id.toString(),
          productId: item.productId.toString(),
          title: item.productTitleSnapshot || product?.title || "Unavailable product",
          slug: product?.slug ?? null,
          thumbnailUrl: product?.thumbnail?.url ?? null,
          purchasedAt: order.updatedAt ?? order.createdAt,
          files,
          productAvailable: Boolean(product),
        };
      }),
    };
  });

  const totalPages = total === 0 ? 0 : Math.ceil(total / limit);
  res.status(200).json({
    success: true,
    data,
    meta: { page, limit, total, totalPages },
  });
}

export async function downloadPurchasedProductFile(req: Request, res: Response): Promise<void> {
  await ensureOrderIndexes();
  await ensureProductIndexes();

  const user = req.user;
  if (!user) {
    throw new HttpError(401, "Authentication required.");
  }

  const productId = parseObjectIdParam(req.params.productId, "product ID");
  const fileIndex = parseFileIndex(req.params.fileIndex);

  // Verify the authenticated buyer has a PAID order containing this product.
  const ownedPaidOrderItem = await orderItemsCollection()
    .aggregate<{ _id: ObjectId }>([
      { $match: { productId } },
      {
        $lookup: {
          from: "orders",
          localField: "orderId",
          foreignField: "_id",
          as: "order",
          pipeline: [
            {
              $match: {
                buyerId: user.id,
                status: "paid",
              },
            },
            { $project: { _id: 1 } },
          ],
        },
      },
      { $unwind: "$order" },
      { $project: { _id: 1 } },
      { $limit: 1 },
    ])
    .next();

  if (!ownedPaidOrderItem) {
    // Do not leak whether the product/order exists for another buyer.
    throw new HttpError(404, "Purchased product not found.");
  }

  const product = await productsCollection().findOne(
    { _id: productId },
    { projection: { _id: 1, files: 1 } },
  );

  if (!product) {
    throw new HttpError(404, "Product files are no longer available.");
  }

  const file = product.files[fileIndex];
  if (!file) {
    throw new HttpError(404, "Requested file was not found.");
  }

  // Cloudinary private_download_url is generated for 5 minutes and fetched
  // server-side only; the client receives streamed bytes with stored filename/MIME.
  await streamPrivateProductFile(file, res);
}
