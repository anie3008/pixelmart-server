import type { Request, Response } from "express";
import { ObjectId } from "mongodb";
import type { OptionalUnlessRequiredId } from "mongodb";
import { getDb } from "../../db/mongo.ts";
import {
  categoriesCollection,
  ensureCategoryIndexes,
  ensureProductIndexes,
  productsCollection,
} from "../../db/collections.ts";
import { HttpError } from "../../lib/httpError.ts";
import { getUploadedFiles } from "../../middlewares/upload.ts";
import {
  cleanupUploadedFiles,
  cleanupUploadedImages,
  deleteCloudinaryFile,
  deleteCloudinaryImage,
  uploadProductFile,
  uploadProductImage,
} from "../../lib/cloudinaryUpload.ts";
import type { UploadedFileAsset, UploadedImageAsset } from "../../lib/cloudinaryUpload.ts";
import type {
  ProductDocument,
  ProductResponse,
  ProductStatus,
} from "./products.types.ts";

const ALLOWED_STATUSES: ProductStatus[] = ["pending", "approved", "rejected"];

function parseObjectId(value: string | string[] | undefined, fieldName: string): ObjectId {
  if (typeof value !== "string" || !ObjectId.isValid(value)) {
    throw new HttpError(400, `Invalid ${fieldName}.`);
  }
  return new ObjectId(value);
}

function getRequiredString(value: unknown, fieldName: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new HttpError(400, `${fieldName} is required.`);
  }
  return value.trim();
}

function getOptionalString(value: unknown, fieldName: string): string | undefined {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }
  if (typeof value !== "string") {
    throw new HttpError(400, `${fieldName} must be a string.`);
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function slugify(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

function parseTags(value: unknown): string[] {
  if (value === undefined || value === null || value === "") {
    return [];
  }

  let rawTags: string[];
  if (Array.isArray(value)) {
    rawTags = value.map((item) => {
      if (typeof item !== "string") {
        throw new HttpError(400, "Each tag must be a string.");
      }
      return item;
    });
  } else if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) {
      return [];
    }
    if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
      try {
        const parsed = JSON.parse(trimmed) as unknown;
        if (!Array.isArray(parsed) || parsed.some((item) => typeof item !== "string")) {
          throw new HttpError(400, "tags must be an array of strings.");
        }
        rawTags = parsed;
      } catch (error) {
        if (error instanceof HttpError) {
          throw error;
        }
        throw new HttpError(400, "tags must be a valid JSON array of strings.");
      }
    } else {
      rawTags = trimmed.split(",");
    }
  } else {
    throw new HttpError(400, "tags must be a string or an array of strings.");
  }

  const cleaned = rawTags.map((tag) => tag.trim()).filter((tag) => tag.length > 0);
  return [...new Set(cleaned)];
}

function parsePrice(value: unknown, fieldName: string): number {
  if (typeof value !== "string" && typeof value !== "number") {
    throw new HttpError(400, `${fieldName} is required.`);
  }

  const raw = typeof value === "number" ? String(value) : value.trim();
  if (!/^\d+$/.test(raw)) {
    throw new HttpError(400, `${fieldName} must be a positive integer in minor units.`);
  }

  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new HttpError(400, `${fieldName} must be a positive integer in minor units.`);
  }

  return parsed;
}

function parseOptionalDiscountPrice(value: unknown): number | undefined {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }
  return parsePrice(value, "discountPrice");
}

function ensureDiscountLessThanPrice(price: number, discountPrice?: number): void {
  if (discountPrice !== undefined && discountPrice >= price) {
    throw new HttpError(400, "discountPrice must be lower than price.");
  }
}

function toResponse(product: ProductDocument): ProductResponse {
  return {
    id: product._id.toString(),
    sellerId: product.sellerId,
    title: product.title,
    slug: product.slug,
    description: product.description,
    categoryId: product.categoryId.toString(),
    tags: product.tags,
    price: product.price,
    discountPrice: product.discountPrice,
    currency: product.currency,
    thumbnail: {
      url: product.thumbnail.url,
      name: product.thumbnail.name,
    },
    previewImages: product.previewImages.map((image) => ({
      url: image.url,
      name: image.name,
    })),
    files: product.files.map((file) => ({
      originalName: file.originalName,
      size: file.size,
      mimeType: file.mimeType,
    })),
    status: product.status,
    ...(product.rejectionReason ? { rejectionReason: product.rejectionReason } : {}),
    createdAt: product.createdAt,
    updatedAt: product.updatedAt,
  };
}

function isDuplicateSlugError(error: unknown): boolean {
  const mongoError = error as { code?: number; keyPattern?: Record<string, unknown> };
  return mongoError.code === 11000 && Boolean(mongoError.keyPattern?.slug);
}

async function ensureIndexes(): Promise<void> {
  await ensureCategoryIndexes();
  await ensureProductIndexes();
}

async function ensureCategoryExists(categoryId: ObjectId): Promise<void> {
  const category = await categoriesCollection().findOne(
    { _id: categoryId },
    { projection: { _id: 1 } },
  );
  if (!category) {
    throw new HttpError(400, "Selected category does not exist.");
  }
}

async function createUniqueSlug(title: string, excludeId?: ObjectId): Promise<string> {
  const baseSlug = slugify(title);
  if (!baseSlug) {
    throw new HttpError(400, "title must contain at least one letter or number.");
  }

  let candidate = baseSlug;
  let suffix = 2;

  while (true) {
    const filter = excludeId
      ? { slug: candidate, _id: { $ne: excludeId } }
      : { slug: candidate };
    const existing = await productsCollection().findOne(filter, { projection: { _id: 1 } });
    if (!existing) {
      return candidate;
    }
    candidate = `${baseSlug}-${suffix}`;
    suffix += 1;
  }
}

async function uploadNewImages(
  thumbnailFile: Express.Multer.File | undefined,
  previewImageFiles: Express.Multer.File[],
): Promise<{ thumbnail?: UploadedImageAsset; previewImages: UploadedImageAsset[] }> {
  let thumbnail: UploadedImageAsset | undefined;
  const previewImages: UploadedImageAsset[] = [];

  try {
    if (thumbnailFile) {
      thumbnail = await uploadProductImage(thumbnailFile, "thumbnails");
    }
    for (const file of previewImageFiles) {
      previewImages.push(await uploadProductImage(file, "previews"));
    }
    return { thumbnail, previewImages };
  } catch (error) {
    const assetsToCleanup: UploadedImageAsset[] = [...previewImages];
    if (thumbnail) {
      assetsToCleanup.push(thumbnail);
    }
    await cleanupUploadedImages(assetsToCleanup);
    throw error;
  }
}

async function uploadNewFiles(files: Express.Multer.File[]): Promise<UploadedFileAsset[]> {
  const uploaded: UploadedFileAsset[] = [];
  try {
    for (const file of files) {
      uploaded.push(await uploadProductFile(file));
    }
    return uploaded;
  } catch (error) {
    await cleanupUploadedFiles(uploaded);
    throw error;
  }
}

async function cleanupReplacedAssets(
  images: UploadedImageAsset[],
  files: UploadedFileAsset[],
): Promise<void> {
  await Promise.all([
    cleanupUploadedImages(images),
    cleanupUploadedFiles(files),
  ]);
}

function getOwnedProductOrThrow(product: ProductDocument | null, sellerId: string): ProductDocument {
  if (!product) {
    throw new HttpError(404, "Product not found.");
  }
  if (product.sellerId !== sellerId) {
    throw new HttpError(403, "You do not have permission to access this product.");
  }
  return product;
}

export async function createProduct(req: Request, res: Response): Promise<void> {
  await ensureIndexes();

  const user = req.user;
  if (!user) {
    throw new HttpError(401, "Authentication required.");
  }

  const title = getRequiredString(req.body?.title, "title");
  const description = getRequiredString(req.body?.description, "description");
  const categoryId = parseObjectId(req.body?.categoryId, "categoryId");
  const tags = parseTags(req.body?.tags);
  const price = parsePrice(req.body?.price, "price");
  const discountPrice = parseOptionalDiscountPrice(req.body?.discountPrice);
  ensureDiscountLessThanPrice(price, discountPrice);

  await ensureCategoryExists(categoryId);

  const { thumbnail: thumbnailFile, previewImages: previewImageFiles, files: productFiles } =
    getUploadedFiles(req);

  if (!thumbnailFile) {
    throw new HttpError(400, "thumbnail is required.");
  }
  if (productFiles.length === 0) {
    throw new HttpError(400, "At least one downloadable product file is required.");
  }

  const slug = await createUniqueSlug(title);

  let thumbnail: UploadedImageAsset | undefined;
  let previewImages: UploadedImageAsset[] = [];
  let uploadedFiles: UploadedFileAsset[] = [];

  try {
    const uploadedImages = await uploadNewImages(thumbnailFile, previewImageFiles);
    thumbnail = uploadedImages.thumbnail;
    previewImages = uploadedImages.previewImages;
    uploadedFiles = await uploadNewFiles(productFiles);
  } catch (error) {
    const imageCleanup: UploadedImageAsset[] = [...previewImages];
    if (thumbnail) {
      imageCleanup.push(thumbnail);
    }
    await cleanupReplacedAssets(imageCleanup, uploadedFiles);
    throw error;
  }

  if (!thumbnail) {
    await cleanupReplacedAssets(previewImages, uploadedFiles);
    throw new HttpError(500, "Thumbnail upload failed.");
  }

  const now = new Date();
  const document = {
    sellerId: user.id,
    title,
    slug,
    description,
    categoryId,
    tags,
    price,
    ...(discountPrice !== undefined ? { discountPrice } : {}),
    currency: "BDT" as const,
    thumbnail,
    previewImages,
    files: uploadedFiles,
    status: "pending" as const,
    createdAt: now,
    updatedAt: now,
  };

  try {
    const result = await productsCollection().insertOne(
      document as OptionalUnlessRequiredId<ProductDocument>,
    );

    const created: ProductDocument = { _id: result.insertedId, ...document };
    res.status(201).json({
      success: true,
      message: "Product created and submitted for review.",
      data: toResponse(created),
    });
  } catch (error) {
    await cleanupReplacedAssets([thumbnail, ...previewImages], uploadedFiles);
    if (isDuplicateSlugError(error)) {
      throw new HttpError(409, "Product slug already exists. Please try a different title.");
    }
    throw error;
  }
}

export async function listMyProducts(req: Request, res: Response): Promise<void> {
  await ensureIndexes();

  const user = req.user;
  if (!user) {
    throw new HttpError(401, "Authentication required.");
  }

  const products = await productsCollection()
    .find({ sellerId: user.id })
    .sort({ createdAt: -1 })
    .toArray();

  res.status(200).json({
    success: true,
    data: products.map(toResponse),
  });
}

export async function getMyProductById(req: Request, res: Response): Promise<void> {
  await ensureIndexes();

  const user = req.user;
  if (!user) {
    throw new HttpError(401, "Authentication required.");
  }

  const productId = parseObjectId(req.params.id, "product ID");
  const product = await productsCollection().findOne({ _id: productId });
  const owned = getOwnedProductOrThrow(product, user.id);

  res.status(200).json({
    success: true,
    data: toResponse(owned),
  });
}

export async function updateMyProduct(req: Request, res: Response): Promise<void> {
  await ensureIndexes();

  const user = req.user;
  if (!user) {
    throw new HttpError(401, "Authentication required.");
  }

  const productId = parseObjectId(req.params.id, "product ID");
  const products = productsCollection();
  const existing = await products.findOne({ _id: productId });
  const owned = getOwnedProductOrThrow(existing, user.id);

  if (req.body?.sellerId !== undefined || req.body?.status !== undefined || req.body?.rejectionReason !== undefined) {
    throw new HttpError(400, "sellerId, status, and rejectionReason cannot be modified by sellers.");
  }

  const title = req.body?.title !== undefined ? getRequiredString(req.body.title, "title") : owned.title;
  const description =
    req.body?.description !== undefined
      ? getRequiredString(req.body.description, "description")
      : owned.description;
  const categoryId =
    req.body?.categoryId !== undefined
      ? parseObjectId(req.body.categoryId, "categoryId")
      : owned.categoryId;
  const tags = req.body?.tags !== undefined ? parseTags(req.body.tags) : owned.tags;
  const price = req.body?.price !== undefined ? parsePrice(req.body.price, "price") : owned.price;
  const discountPrice =
    req.body?.discountPrice !== undefined
      ? parseOptionalDiscountPrice(req.body.discountPrice)
      : owned.discountPrice;
  ensureDiscountLessThanPrice(price, discountPrice);

  if (String(categoryId) !== String(owned.categoryId)) {
    await ensureCategoryExists(categoryId);
  }

  const { thumbnail: thumbnailFile, previewImages: previewImageFiles, files: productFiles } =
    getUploadedFiles(req);

  const slug =
    title !== owned.title ? await createUniqueSlug(title, owned._id) : owned.slug;

  let newThumbnail: UploadedImageAsset | undefined;
  let newPreviewImages: UploadedImageAsset[] | undefined;
  let newFiles: UploadedFileAsset[] | undefined;

  try {
    if (thumbnailFile) {
      const uploaded = await uploadNewImages(thumbnailFile, []);
      newThumbnail = uploaded.thumbnail;
    }
    if (previewImageFiles.length > 0) {
      const uploaded = await uploadNewImages(undefined, previewImageFiles);
      newPreviewImages = uploaded.previewImages;
    }
    if (productFiles.length > 0) {
      newFiles = await uploadNewFiles(productFiles);
    }
  } catch (error) {
    const imagesToCleanup: UploadedImageAsset[] = [];
    if (newThumbnail) imagesToCleanup.push(newThumbnail);
    if (newPreviewImages) imagesToCleanup.push(...newPreviewImages);
    await cleanupReplacedAssets(imagesToCleanup, newFiles ?? []);
    throw error;
  }

  const now = new Date();
  const updateSet: Partial<ProductDocument> = {
    title,
    slug,
    description,
    categoryId,
    tags,
    price,
    currency: "BDT",
    status: "pending",
    updatedAt: now,
  };

  if (discountPrice !== undefined) {
    updateSet.discountPrice = discountPrice;
  }
  if (newThumbnail) {
    updateSet.thumbnail = newThumbnail;
  }
  if (newPreviewImages) {
    updateSet.previewImages = newPreviewImages;
  }
  if (newFiles) {
    updateSet.files = newFiles;
  }

  const unsetFields: Record<string, ""> = {};
  if (discountPrice === undefined && owned.discountPrice !== undefined) {
    unsetFields.discountPrice = "";
  }
  // Edited products return to pending review; clear stale rejection reason.
  if (owned.rejectionReason) {
    unsetFields.rejectionReason = "";
  }

  try {
    const updated = await products.findOneAndUpdate(
      { _id: owned._id, sellerId: user.id },
      {
        $set: updateSet,
        ...(Object.keys(unsetFields).length > 0 ? { $unset: unsetFields } : {}),
      },
      { returnDocument: "after" },
    );

    if (!updated) {
      await cleanupReplacedAssets(
        [newThumbnail, ...(newPreviewImages ?? [])].filter(Boolean) as UploadedImageAsset[],
        newFiles ?? [],
      );
      throw new HttpError(404, "Product not found.");
    }

    const replacedImages: UploadedImageAsset[] = [];
    const replacedFiles: UploadedFileAsset[] = [];
    if (newThumbnail) replacedImages.push(owned.thumbnail);
    if (newPreviewImages) replacedImages.push(...owned.previewImages);
    if (newFiles) replacedFiles.push(...owned.files);
    await cleanupReplacedAssets(replacedImages, replacedFiles);

    res.status(200).json({
      success: true,
      message: "Product updated and submitted for review.",
      data: toResponse(updated),
    });
  } catch (error) {
    await cleanupReplacedAssets(
      [newThumbnail, ...(newPreviewImages ?? [])].filter(Boolean) as UploadedImageAsset[],
      newFiles ?? [],
    );
    if (isDuplicateSlugError(error)) {
      throw new HttpError(409, "Product slug already exists. Please try a different title.");
    }
    throw error;
  }
}

export async function deleteMyProduct(req: Request, res: Response): Promise<void> {
  await ensureIndexes();

  const user = req.user;
  if (!user) {
    throw new HttpError(401, "Authentication required.");
  }

  const productId = parseObjectId(req.params.id, "product ID");
  const products = productsCollection();
  const existing = await products.findOne({ _id: productId });
  const owned = getOwnedProductOrThrow(existing, user.id);

  const result = await products.deleteOne({ _id: owned._id, sellerId: user.id });
  if (result.deletedCount === 0) {
    throw new HttpError(404, "Product not found.");
  }

  await cleanupReplacedAssets(
    [owned.thumbnail, ...owned.previewImages],
    owned.files,
  );

  res.status(200).json({
    success: true,
    message: "Product deleted successfully.",
  });
}

export async function listProductsAdmin(req: Request, res: Response): Promise<void> {
  await ensureIndexes();

  const statusQuery = req.query.status;
  const filter: { status?: ProductStatus } = {};

  if (statusQuery !== undefined) {
    if (typeof statusQuery !== "string" || !ALLOWED_STATUSES.includes(statusQuery as ProductStatus)) {
      throw new HttpError(400, "Invalid status filter. Use pending, approved, or rejected.");
    }
    filter.status = statusQuery as ProductStatus;
  }

  const products = await productsCollection()
    .find(filter)
    .sort({ createdAt: -1 })
    .toArray();

  res.status(200).json({
    success: true,
    data: products.map(toResponse),
  });
}

export async function getProductByIdAdmin(req: Request, res: Response): Promise<void> {
  await ensureIndexes();

  const productId = parseObjectId(req.params.id, "product ID");
  const product = await productsCollection().findOne({ _id: productId });

  if (!product) {
    throw new HttpError(404, "Product not found.");
  }

  res.status(200).json({
    success: true,
    data: toResponse(product),
  });
}

export async function approveProductAdmin(req: Request, res: Response): Promise<void> {
  await ensureIndexes();

  const productId = parseObjectId(req.params.id, "product ID");
  const products = productsCollection();
  const existing = await products.findOne({ _id: productId });

  if (!existing) {
    throw new HttpError(404, "Product not found.");
  }
  if (existing.status !== "pending") {
    throw new HttpError(409, `Only pending products can be approved. Current status: ${existing.status}.`);
  }

  const updated = await products.findOneAndUpdate(
    { _id: productId, status: "pending" },
    {
      $set: { status: "approved", updatedAt: new Date() },
      $unset: { rejectionReason: "" },
    },
    { returnDocument: "after" },
  );

  if (!updated) {
    throw new HttpError(409, "Product is no longer pending. Please refresh and try again.");
  }

  res.status(200).json({
    success: true,
    message: "Product approved successfully.",
    data: toResponse(updated),
  });
}

export async function rejectProductAdmin(req: Request, res: Response): Promise<void> {
  await ensureIndexes();

  const productId = parseObjectId(req.params.id, "product ID");
  const products = productsCollection();
  const existing = await products.findOne({ _id: productId });

  if (!existing) {
    throw new HttpError(404, "Product not found.");
  }
  if (existing.status !== "pending") {
    throw new HttpError(409, `Only pending products can be rejected. Current status: ${existing.status}.`);
  }

  const rejectionReason = getOptionalString(req.body?.rejectionReason, "rejectionReason");
  const updateDoc: Partial<ProductDocument> = {
    status: "rejected",
    updatedAt: new Date(),
  };
  if (rejectionReason) {
    updateDoc.rejectionReason = rejectionReason;
  }

  const updated = await products.findOneAndUpdate(
    { _id: productId, status: "pending" },
    {
      $set: updateDoc,
      ...(rejectionReason ? {} : { $unset: { rejectionReason: "" } }),
    },
    { returnDocument: "after" },
  );

  if (!updated) {
    throw new HttpError(409, "Product is no longer pending. Please refresh and try again.");
  }

  res.status(200).json({
    success: true,
    message: "Product rejected.",
    data: toResponse(updated),
  });
}
