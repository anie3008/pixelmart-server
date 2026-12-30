import type { Request, Response } from "express";
import { ObjectId } from "mongodb";
import type { OptionalUnlessRequiredId } from "mongodb";
import { getDb } from "../../db/mongo.ts";
import {
  ensureSellerApplicationIndexes,
  sellerApplicationsCollection,
} from "../../db/collections.ts";
import { HttpError } from "../../lib/httpError.ts";
import { toUserObjectId } from "../../lib/userObjectId.ts";
import type {
  SellerApplicationDocument,
  SellerApplicationResponse,
  SellerApplicationStatus,
} from "./sellers.types.ts";

const ALLOWED_STATUSES: SellerApplicationStatus[] = [
  "pending",
  "approved",
  "rejected",
];

function getRequiredString(value: unknown, fieldName: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new HttpError(400, `${fieldName} is required.`);
  }
  return value.trim();
}

function parseApplicationId(idParam: string | string[]): ObjectId {
  if (typeof idParam !== "string" || !ObjectId.isValid(idParam)) {
    throw new HttpError(400, "Invalid seller application ID.");
  }
  return new ObjectId(idParam);
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function toResponse(
  application: SellerApplicationDocument,
): SellerApplicationResponse {
  return {
    id: application._id.toString(),
    userId: application.userId,
    storeName: application.storeName,
    storeDescription: application.storeDescription,
    contactInfo: application.contactInfo,
    status: application.status,
    ...(application.reviewedBy ? { reviewedBy: application.reviewedBy } : {}),
    ...(application.reviewNote ? { reviewNote: application.reviewNote } : {}),
    createdAt: application.createdAt,
    updatedAt: application.updatedAt,
  };
}

async function ensureIndexes(): Promise<void> {
  await ensureSellerApplicationIndexes();
}

export async function submitSellerApplication(
  req: Request,
  res: Response,
): Promise<void> {
  await ensureIndexes();

  const user = req.user;
  if (!user) {
    throw new HttpError(401, "Authentication required.");
  }

  const storeName = getRequiredString(req.body?.storeName, "storeName");
  const storeDescription = getRequiredString(
    req.body?.storeDescription,
    "storeDescription",
  );
  const contactInfo = getRequiredString(req.body?.contactInfo, "contactInfo");

  const applications = sellerApplicationsCollection();

  const existingApplication = await applications.findOne({ userId: user.id });
  if (existingApplication) {
    throw new HttpError(
      409,
      `You already have a ${existingApplication.status} seller application.`,
    );
  }

  const approvedNameConflict = await applications.findOne(
    {
      status: "approved",
      storeName: { $regex: `^${escapeRegex(storeName)}$`, $options: "i" },
    },
    { collation: { locale: "en", strength: 2 } },
  );

  if (approvedNameConflict) {
    throw new HttpError(409, "Store name is already in use.");
  }

  const now = new Date();
  const document = {
    userId: user.id,
    storeName,
    storeDescription,
    contactInfo,
    status: "pending" as const,
    createdAt: now,
    updatedAt: now,
  };

  try {
    const result = await applications.insertOne(
      document as OptionalUnlessRequiredId<SellerApplicationDocument>,
    );

    const createdApplication: SellerApplicationDocument = {
      _id: result.insertedId,
      ...document,
    };

    res.status(201).json({
      success: true,
      message: "Seller application submitted successfully.",
      data: toResponse(createdApplication),
    });
  } catch (error) {
    const mongoError = error as { code?: number; keyPattern?: Record<string, unknown> };
    if (mongoError.code === 11000 && mongoError.keyPattern?.userId) {
      throw new HttpError(409, "You already have a seller application.");
    }
    if (mongoError.code === 11000 && mongoError.keyPattern?.storeName) {
      throw new HttpError(409, "Store name is already in use.");
    }
    throw error;
  }
}

export async function getMySellerApplication(
  req: Request,
  res: Response,
): Promise<void> {
  await ensureIndexes();

  const user = req.user;
  if (!user) {
    throw new HttpError(401, "Authentication required.");
  }

  const application = await sellerApplicationsCollection().findOne({
    userId: user.id,
  });

  if (!application) {
    throw new HttpError(404, "Seller application not found.");
  }

  res.status(200).json({
    success: true,
    data: toResponse(application),
  });
}

export async function listSellerApplications(
  req: Request,
  res: Response,
): Promise<void> {
  await ensureIndexes();

  const statusQuery = req.query.status;
  const filter: { status?: SellerApplicationStatus } = {};

  if (statusQuery !== undefined) {
    if (
      typeof statusQuery !== "string" ||
      !ALLOWED_STATUSES.includes(statusQuery as SellerApplicationStatus)
    ) {
      throw new HttpError(
        400,
        "Invalid status filter. Use pending, approved, or rejected.",
      );
    }
    filter.status = statusQuery as SellerApplicationStatus;
  }

  const applications = await sellerApplicationsCollection()
    .find(filter)
    .sort({ createdAt: -1 })
    .toArray();

  res.status(200).json({
    success: true,
    data: applications.map(toResponse),
  });
}

export async function getSellerApplicationById(
  req: Request,
  res: Response,
): Promise<void> {
  await ensureIndexes();

  const applicationId = parseApplicationId(req.params.id);
  const application = await sellerApplicationsCollection().findOne({
    _id: applicationId,
  });

  if (!application) {
    throw new HttpError(404, "Seller application not found.");
  }

  res.status(200).json({
    success: true,
    data: toResponse(application),
  });
}

export async function approveSellerApplication(
  req: Request,
  res: Response,
): Promise<void> {
  await ensureIndexes();

  const adminUser = req.user;
  if (!adminUser) {
    throw new HttpError(401, "Authentication required.");
  }

  const applicationId = parseApplicationId(req.params.id);
  const applications = sellerApplicationsCollection();
  const application = await applications.findOne({ _id: applicationId });

  if (!application) {
    throw new HttpError(404, "Seller application not found.");
  }

  if (application.status !== "pending") {
    throw new HttpError(
      409,
      `Only pending applications can be approved. Current status: ${application.status}.`,
    );
  }

  const approvedNameConflict = await applications.findOne(
    {
      _id: { $ne: applicationId },
      status: "approved",
      storeName: { $regex: `^${escapeRegex(application.storeName)}$`, $options: "i" },
    },
    { collation: { locale: "en", strength: 2 } },
  );

  if (approvedNameConflict) {
    throw new HttpError(409, "Store name is already in use by an approved seller.");
  }

  const now = new Date();

  let updatedApplication: SellerApplicationDocument | null;
  try {
    updatedApplication = await applications.findOneAndUpdate(
      { _id: applicationId, status: "pending" },
      {
        $set: {
          status: "approved",
          reviewedBy: adminUser.id,
          updatedAt: now,
        },
      },
      { returnDocument: "after" },
    );
  } catch (error) {
    const mongoError = error as { code?: number };
    if (mongoError.code === 11000) {
      throw new HttpError(409, "Store name is already in use by an approved seller.");
    }
    throw error;
  }

  if (!updatedApplication) {
    throw new HttpError(
      409,
      "Seller application is no longer pending. Please refresh and try again.",
    );
  }

  const userObjectId = toUserObjectId(application.userId);
  const userResult = userObjectId
    ? await getDb().collection("user").updateOne(
        { _id: userObjectId, role: "buyer" },
        { $set: { role: "seller" } },
      )
    : { matchedCount: 0 };

  if (userResult.matchedCount === 0) {
    // The application is already approved; report clearly if the user record is missing/unexpected.
    const existingUser = userObjectId
      ? await getDb()
          .collection("user")
          .findOne({ _id: userObjectId }, { projection: { _id: 1, role: 1 } })
      : null;
    if (!existingUser) {
      throw new HttpError(
        404,
        "Application approved, but the applicant user record was not found.",
      );
    }
  }

  res.status(200).json({
    success: true,
    message: "Seller application approved successfully.",
    data: toResponse(updatedApplication),
  });
}

export async function rejectSellerApplication(
  req: Request,
  res: Response,
): Promise<void> {
  await ensureIndexes();

  const adminUser = req.user;
  if (!adminUser) {
    throw new HttpError(401, "Authentication required.");
  }

  const applicationId = parseApplicationId(req.params.id);
  const applications = sellerApplicationsCollection();
  const application = await applications.findOne({ _id: applicationId });

  if (!application) {
    throw new HttpError(404, "Seller application not found.");
  }

  if (application.status !== "pending") {
    throw new HttpError(
      409,
      `Only pending applications can be rejected. Current status: ${application.status}.`,
    );
  }

  let reviewNote: string | undefined;
  if (req.body?.reviewNote !== undefined) {
    if (typeof req.body.reviewNote !== "string") {
      throw new HttpError(400, "reviewNote must be a string.");
    }
    const trimmedNote = req.body.reviewNote.trim();
    if (trimmedNote.length > 0) {
      reviewNote = trimmedNote;
    }
  }

  const now = new Date();
  const updateDoc: Partial<SellerApplicationDocument> = {
    status: "rejected",
    reviewedBy: adminUser.id,
    updatedAt: now,
  };
  if (reviewNote) {
    updateDoc.reviewNote = reviewNote;
  }

  const updatedApplication = await applications.findOneAndUpdate(
    { _id: applicationId, status: "pending" },
    {
      $set: updateDoc,
      ...(reviewNote ? {} : { $unset: { reviewNote: "" } }),
    },
    { returnDocument: "after" },
  );

  if (!updatedApplication) {
    throw new HttpError(
      409,
      "Seller application is no longer pending. Please refresh and try again.",
    );
  }

  res.status(200).json({
    success: true,
    message: "Seller application rejected.",
    data: toResponse(updatedApplication),
  });
}
