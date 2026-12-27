import type { Request, Response } from "express";
import { ObjectId } from "mongodb";
import type { Document, OptionalUnlessRequiredId } from "mongodb";
import { getDb } from "../../db/mongo.ts";
import {
  categoriesCollection,
  ensureCategoryIndexes,
  ensureProductIndexes,
  ensureReviewIndexes,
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
  PublicProductCategory,
  PublicProductResponse,
  PublicProductSeller,
} from "./products.types.ts";

const ALLOWED_STATUSES: ProductStatus[] = ["pending", "approved", "rejected"];

const PUBLIC_DEFAULT_PAGE = 1;
const PUBLIC_DEFAULT_LIMIT = 12;
const PUBLIC_MAX_LIMIT = 48;

const PUBLIC_SORT_OPTIONS = {
  latest: { createdAt: -1, _id: -1 },
  price_asc: { price: 1, createdAt: -1, _id: -1 },
  price_desc: { price: -1, createdAt: -1, _id: -1 },
} as const;

type PublicSortKey = keyof typeof PUBLIC_SORT_OPTIONS;

const FILE_TYPE_FILTERS: Record<string, { extensions: string[]; mimeTypes: string[] }> = {
  pdf: { extensions: [".pdf"], mimeTypes: ["application/pdf"] },
  zip: { extensions: [".zip"], mimeTypes: ["application/zip", "application/x-zip-compressed", "multipart/x-zip"] },
  psd: { extensions: [".psd"], mimeTypes: ["image/vnd.adobe.photoshop", "application/photoshop", "application/x-photoshop"] },
  ai: { extensions: [".ai"], mimeTypes: ["application/postscript", "application/illustrator", "application/vnd.adobe.illustrator"] },
  fig: { extensions: [".fig"], mimeTypes: ["application/octet-stream", "application/x-fig"] },
  svg: { extensions: [".svg"], mimeTypes: ["image/svg+xml"] },
  png: { extensions: [".png"], mimeTypes: ["image/png"] },
  jpg: { extensions: [".jpg", ".jpeg"], mimeTypes: ["image/jpeg"] },
  jpeg: { extensions: [".jpg", ".jpeg"], mimeTypes: ["image/jpeg"] },
  webp: { extensions: [".webp"], mimeTypes: ["image/webp"] },
  gif: { extensions: [".gif"], mimeTypes: ["image/gif"] },
  mp3: { extensions: [".mp3"], mimeTypes: ["audio/mpeg"] },
  wav: { extensions: [".wav"], mimeTypes: ["audio/wav", "audio/x-wav"] },
  mp4: { extensions: [".mp4"], mimeTypes: ["video/mp4"] },
  mov: { extensions: [".mov"], mimeTypes: ["video/quicktime"] },
  txt: { extensions: [".txt"], mimeTypes: ["text/plain"] },
  md: { extensions: [".md"], mimeTypes: ["text/markdown", "text/plain"] },
  json: { extensions: [".json"], mimeTypes: ["application/json"] },
  csv: { extensions: [".csv"], mimeTypes: ["text/csv"] },
  doc: { extensions: [".doc"], mimeTypes: ["application/msword"] },
  docx: { extensions: [".docx"], mimeTypes: ["application/vnd.openxmlformats-officedocument.wordprocessingml.document"] },
  xls: { extensions: [".xls"], mimeTypes: ["application/vnd.ms-excel"] },
  xlsx: { extensions: [".xlsx"], mimeTypes: ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"] },
  ppt: { extensions: [".ppt"], mimeTypes: ["application/vnd.ms-powerpoint"] },
  pptx: { extensions: [".pptx"], mimeTypes: ["application/vnd.openxmlformats-officedocument.presentationml.presentation"] },
  epub: { extensions: [".epub"], mimeTypes: ["application/epub+zip"] },
  rar: { extensions: [".rar"], mimeTypes: ["application/vnd.rar", "application/x-rar-compressed"] },
  "7z": { extensions: [".7z"], mimeTypes: ["application/x-7z-compressed"] },
  tar: { extensions: [".tar"], mimeTypes: ["application/x-tar"] },
  gz: { extensions: [".gz", ".tgz"], mimeTypes: ["application/gzip", "application/x-gzip"] },
};

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function parsePositiveIntQuery(
  value: unknown,
  fieldName: string,
  defaultValue: number,
  options?: { min?: number; max?: number },
): number {
  if (value === undefined || value === null || value === "") {
    return defaultValue;
  }
  if (typeof value !== "string" || !/^\d+$/.test(value.trim())) {
    throw new HttpError(400, `${fieldName} must be a positive integer.`);
  }
  const parsed = Number(value.trim());
  const min = options?.min ?? 1;
  const max = options?.max ?? Number.MAX_SAFE_INTEGER;
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new HttpError(400, `${fieldName} must be between ${min} and ${max}.`);
  }
  return parsed;
}

function parseOptionalPriceQuery(value: unknown, fieldName: string): number | undefined {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }
  if (typeof value !== "string" || !/^\d+$/.test(value.trim())) {
    throw new HttpError(400, `${fieldName} must be a non-negative integer (minor units).`);
  }
  const parsed = Number(value.trim());
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new HttpError(400, `${fieldName} must be a non-negative integer (minor units).`);
  }
  return parsed;
}

function parseSortQuery(value: unknown): PublicSortKey {
  if (value === undefined || value === null || value === "") {
    return "latest";
  }
  if (typeof value !== "string") {
    throw new HttpError(400, "Invalid sort value.");
  }
  const normalized = value.trim().toLowerCase() as PublicSortKey;
  if (!(normalized in PUBLIC_SORT_OPTIONS)) {
    throw new HttpError(400, "Invalid sort value. Use latest, price_asc, or price_desc.");
  }
  return normalized;
}

function parseSearchQuery(value: unknown): string | undefined {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }
  if (typeof value !== "string") {
    throw new HttpError(400, "search must be a string.");
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return undefined;
  }
  if (trimmed.length > 100) {
    throw new HttpError(400, "search must be 100 characters or fewer.");
  }
  return trimmed;
}

function parseFileTypeQuery(value: unknown): { extensions: string[]; mimeTypes: string[] } | undefined {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }
  if (typeof value !== "string") {
    throw new HttpError(400, "fileType must be a string.");
  }
  const normalized = value.trim().toLowerCase();
  if (!normalized) {
    return undefined;
  }
  const match = FILE_TYPE_FILTERS[normalized];
  if (!match) {
    throw new HttpError(400, "Invalid fileType filter.");
  }
  return match;
}

export function buildPublicProductPipeline(
  match: Document,
  sort: Record<string, 1 | -1>,
  postLookupMatch?: Document,
): Document[] {
  return [
    { $match: match },
    {
      $lookup: {
        from: "user",
        let: { sellerId: "$sellerId" },
        pipeline: [
          {
            $match: {
              $expr: {
                $eq: [
                  "$_id",
                  {
                    $convert: {
                      input: "$$sellerId",
                      to: "objectId",
                      onError: null,
                      onNull: null,
                    },
                  },
                ],
              },
            },
          },
          { $project: { _id: 1, status: 1 } },
        ],
        as: "sellerUser",
      },
    },
    { $unwind: "$sellerUser" },
    { $match: { "sellerUser.status": "active" } },
    {
      $lookup: {
        from: "sellerApplications",
        let: { sellerId: "$sellerId" },
        pipeline: [
          {
            $match: {
              $expr: {
                $and: [
                  { $eq: ["$userId", "$$sellerId"] },
                  { $eq: ["$status", "approved"] },
                ],
              },
            },
          },
          { $project: { _id: 0, storeName: 1 } },
          { $limit: 1 },
        ],
        as: "sellerAppArr",
      },
    },
    {
      $addFields: {
        sellerApp: { $first: "$sellerAppArr" },
      },
    },
    ...(postLookupMatch ? [{ $match: postLookupMatch }] : []),
    {
      $lookup: {
        from: "categories",
        localField: "categoryId",
        foreignField: "_id",
        as: "categoryArr",
        pipeline: [{ $project: { _id: 1, name: 1, slug: 1 } }],
      },
    },
    {
      $addFields: {
        categoryDoc: { $first: "$categoryArr" },
      },
    },
    {
      $lookup: {
        from: "reviews",
        let: { productId: "$_id" },
        pipeline: [
          { $match: { $expr: { $eq: ["$productId", "$$productId"] } } },
          {
            $group: {
              _id: null,
              averageRating: { $avg: "$rating" },
              reviewCount: { $sum: 1 },
            },
          },
        ],
        as: "reviewStatsArr",
      },
    },
    {
      $addFields: {
        reviewStats: { $first: "$reviewStatsArr" },
      },
    },
    { $project: { sellerUser: 0, sellerAppArr: 0, categoryArr: 0, reviewStatsArr: 0 } },
    { $sort: sort },
  ];
}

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

export type PublicProductAggregateResult = ProductDocument & {
  categoryDoc?: { _id: ObjectId; name: string; slug: string } | null;
  sellerApp?: { storeName: string } | null;
  reviewStats?: { averageRating?: number; reviewCount?: number } | null;
};

export function toPublicProductResponse(product: PublicProductAggregateResult): PublicProductResponse {
  const category: PublicProductCategory | null = product.categoryDoc
    ? {
        id: product.categoryDoc._id.toString(),
        name: product.categoryDoc.name,
        slug: product.categoryDoc.slug,
      }
    : null;

  const seller: PublicProductSeller | null = product.sellerApp?.storeName
    ? { storeName: product.sellerApp.storeName }
    : null;
  const reviewCount = product.reviewStats?.reviewCount ?? 0;
  const averageRating = reviewCount > 0
    ? Math.round((product.reviewStats?.averageRating ?? 0) * 10) / 10
    : 0;

  return {
    id: product._id.toString(),
    title: product.title,
    slug: product.slug,
    description: product.description,
    price: product.price,
    discountPrice: product.discountPrice,
    currency: product.currency,
    category,
    tags: product.tags,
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
    seller,
    averageRating,
    reviewCount,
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
  await ensureReviewIndexes();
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

export async function listPublicProducts(req: Request, res: Response): Promise<void> {
  await ensureIndexes();

  const search = parseSearchQuery(req.query.search);
  const minPrice = parseOptionalPriceQuery(req.query.minPrice, "minPrice");
  const maxPrice = parseOptionalPriceQuery(req.query.maxPrice, "maxPrice");
  const sortKey = parseSortQuery(req.query.sort);
  const page = parsePositiveIntQuery(req.query.page, "page", PUBLIC_DEFAULT_PAGE, { min: 1, max: 100000 });
  const limit = parsePositiveIntQuery(req.query.limit, "limit", PUBLIC_DEFAULT_LIMIT, { min: 1, max: PUBLIC_MAX_LIMIT });
  const fileType = parseFileTypeQuery(req.query.fileType);

  if (minPrice !== undefined && maxPrice !== undefined && minPrice > maxPrice) {
    throw new HttpError(400, "minPrice cannot be greater than maxPrice.");
  }

  const match: Document = { status: "approved" };

  if (req.query.category !== undefined && req.query.category !== "") {
    if (typeof req.query.category !== "string") {
      throw new HttpError(400, "Invalid category ID.");
    }
    if (!ObjectId.isValid(req.query.category)) {
      throw new HttpError(400, "Invalid category ID.");
    }
    match.categoryId = new ObjectId(req.query.category);
  }

  if (minPrice !== undefined || maxPrice !== undefined) {
    match.price = {};
    if (minPrice !== undefined) {
      match.price.$gte = minPrice;
    }
    if (maxPrice !== undefined) {
      match.price.$lte = maxPrice;
    }
  }

  let postLookupMatch: Document | undefined;
  if (search) {
    const regex = new RegExp(escapeRegex(search), "i");
    postLookupMatch = {
      $or: [
        { title: { $regex: regex } },
        { description: { $regex: regex } },
        { tags: { $elemMatch: { $regex: regex } } },
        { "sellerApp.storeName": { $regex: regex } },
      ],
    };
  }

  if (fileType) {
    const extensionRegex = new RegExp(
      `(${fileType.extensions.map((ext) => escapeRegex(ext)).join("|")})$`,
      "i",
    );
    match.files = {
      $elemMatch: {
        $or: [
          { mimeType: { $in: fileType.mimeTypes } },
          { originalName: { $regex: extensionRegex } },
        ],
      },
    };
  }

  const sort = PUBLIC_SORT_OPTIONS[sortKey];
  const skip = (page - 1) * limit;
  const pipeline = buildPublicProductPipeline(match, sort, postLookupMatch);

  const [result] = await productsCollection()
    .aggregate<{ items: PublicProductAggregateResult[]; totalCount: Array<{ count: number }> }>([
      ...pipeline,
      {
        $facet: {
          items: [{ $skip: skip }, { $limit: limit }],
          totalCount: [{ $count: "count" }],
        },
      },
    ])
    .toArray();

  const items = result?.items ?? [];
  const total = result?.totalCount?.[0]?.count ?? 0;
  const totalPages = total === 0 ? 0 : Math.ceil(total / limit);

  res.status(200).json({
    success: true,
    data: items.map(toPublicProductResponse),
    meta: {
      page,
      limit,
      total,
      totalPages,
    },
  });
}

export async function getPublicProductBySlug(req: Request, res: Response): Promise<void> {
  await ensureIndexes();

  const slugParam = req.params.slug;
  if (typeof slugParam !== "string" || slugParam.trim().length === 0) {
    throw new HttpError(400, "Invalid product slug.");
  }
  const slug = slugParam.trim().toLowerCase();

  const sort = PUBLIC_SORT_OPTIONS.latest;
  const pipeline = buildPublicProductPipeline({ status: "approved", slug }, sort);

  const [product] = await productsCollection()
    .aggregate<PublicProductAggregateResult>([...pipeline, { $limit: 1 }])
    .toArray();

  if (!product) {
    throw new HttpError(404, "Product not found.");
  }

  res.status(200).json({
    success: true,
    data: toPublicProductResponse(product),
  });
}
