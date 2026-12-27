import type { Request, Response } from "express";
import { ObjectId } from "mongodb";
import type { OptionalUnlessRequiredId } from "mongodb";
import { getDb } from "../../db/mongo.ts";
import {
  categoriesCollection,
  ensureCategoryIndexes,
} from "../../db/collections.ts";
import { HttpError } from "../../lib/httpError.ts";
import type { CategoryDocument, CategoryResponse } from "./categories.types.ts";

function parseCategoryId(idParam: string | string[]): ObjectId {
  if (typeof idParam !== "string" || !ObjectId.isValid(idParam)) {
    throw new HttpError(400, "Invalid category ID.");
  }
  return new ObjectId(idParam);
}

function getRequiredString(value: unknown, fieldName: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new HttpError(400, `${fieldName} is required.`);
  }
  return value.trim();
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

function resolveSlug(name: string, slugValue: unknown): string {
  let slugSource: string;

  if (slugValue === undefined || slugValue === null || slugValue === "") {
    slugSource = name;
  } else {
    if (typeof slugValue !== "string" || slugValue.trim().length === 0) {
      throw new HttpError(400, "slug must be a non-empty string.");
    }
    slugSource = slugValue;
  }

  const slug = slugify(slugSource);
  if (!slug) {
    throw new HttpError(400, "slug must contain at least one letter or number.");
  }

  return slug;
}

function toResponse(category: CategoryDocument): CategoryResponse {
  return {
    id: category._id.toString(),
    name: category.name,
    slug: category.slug,
    createdAt: category.createdAt,
    updatedAt: category.updatedAt,
  };
}

function isDuplicateSlugError(error: unknown): boolean {
  const mongoError = error as { code?: number; keyPattern?: Record<string, unknown> };
  return mongoError.code === 11000 && Boolean(mongoError.keyPattern?.slug);
}

export async function listCategories(_req: Request, res: Response): Promise<void> {
  await ensureCategoryIndexes();

  const categories = await categoriesCollection()
    .find({})
    .sort({ name: 1 })
    .toArray();

  res.status(200).json({
    success: true,
    data: categories.map(toResponse),
  });
}

export async function getCategoryById(req: Request, res: Response): Promise<void> {
  await ensureCategoryIndexes();

  const categoryId = parseCategoryId(req.params.id);
  const category = await categoriesCollection().findOne({ _id: categoryId });

  if (!category) {
    throw new HttpError(404, "Category not found.");
  }

  res.status(200).json({
    success: true,
    data: toResponse(category),
  });
}

export async function createCategory(req: Request, res: Response): Promise<void> {
  await ensureCategoryIndexes();

  const name = getRequiredString(req.body?.name, "name");
  const slug = resolveSlug(name, req.body?.slug);

  const now = new Date();
  const document = {
    name,
    slug,
    createdAt: now,
    updatedAt: now,
  };

  try {
    const result = await categoriesCollection().insertOne(
      document as OptionalUnlessRequiredId<CategoryDocument>,
    );

    const createdCategory: CategoryDocument = {
      _id: result.insertedId,
      ...document,
    };

    res.status(201).json({
      success: true,
      message: "Category created successfully.",
      data: toResponse(createdCategory),
    });
  } catch (error) {
    if (isDuplicateSlugError(error)) {
      throw new HttpError(409, "Category slug already exists.");
    }
    throw error;
  }
}

export async function updateCategory(req: Request, res: Response): Promise<void> {
  await ensureCategoryIndexes();

  const categoryId = parseCategoryId(req.params.id);
  const categories = categoriesCollection();
  const existing = await categories.findOne({ _id: categoryId });

  if (!existing) {
    throw new HttpError(404, "Category not found.");
  }

  const hasName = req.body?.name !== undefined;
  const hasSlug = req.body?.slug !== undefined;

  if (!hasName && !hasSlug) {
    throw new HttpError(400, "At least one of name or slug is required.");
  }

  const name = hasName ? getRequiredString(req.body?.name, "name") : existing.name;
  const slug = hasSlug
    ? resolveSlug(name, req.body?.slug)
    : hasName
      ? resolveSlug(name, undefined)
      : existing.slug;

  try {
    const updated = await categories.findOneAndUpdate(
      { _id: categoryId },
      {
        $set: {
          name,
          slug,
          updatedAt: new Date(),
        },
      },
      { returnDocument: "after" },
    );

    if (!updated) {
      throw new HttpError(404, "Category not found.");
    }

    res.status(200).json({
      success: true,
      message: "Category updated successfully.",
      data: toResponse(updated),
    });
  } catch (error) {
    if (isDuplicateSlugError(error)) {
      throw new HttpError(409, "Category slug already exists.");
    }
    throw error;
  }
}

export async function deleteCategory(req: Request, res: Response): Promise<void> {
  await ensureCategoryIndexes();

  const categoryId = parseCategoryId(req.params.id);
  const categories = categoriesCollection();
  const existing = await categories.findOne({ _id: categoryId });

  if (!existing) {
    throw new HttpError(404, "Category not found.");
  }

  const productUsingCategory = await getDb().collection("products").findOne(
    { categoryId },
    { projection: { _id: 1 } },
  );

  if (productUsingCategory) {
    throw new HttpError(409, "Category cannot be deleted because it is used by existing products.");
  }

  const result = await categories.deleteOne({ _id: categoryId });
  if (result.deletedCount === 0) {
    throw new HttpError(404, "Category not found.");
  }

  res.status(200).json({
    success: true,
    message: "Category deleted successfully.",
  });
}
