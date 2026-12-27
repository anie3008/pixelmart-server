import { Readable } from "node:stream";
import { cloudinary } from "../config/cloudinary.ts";
import { HttpError } from "./httpError.ts";

interface CloudinaryUploadResult {
  public_id: string;
  secure_url: string;
  bytes: number;
  resource_type: string;
}

export interface UploadedImageAsset {
  key: string;
  url: string;
  name: string;
}

export interface UploadedFileAsset {
  key: string;
  originalName: string;
  size: number;
  mimeType: string;
}

function uploadBuffer(
  buffer: Buffer,
  options: Record<string, unknown>,
): Promise<CloudinaryUploadResult> {
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(options, (error, result) => {
      if (error || !result) {
        reject(error ?? new Error("Cloudinary upload failed."));
        return;
      }
      resolve(result as CloudinaryUploadResult);
    });

    Readable.from(buffer).pipe(stream);
  });
}

export async function uploadProductImage(
  file: Express.Multer.File,
  folder: "thumbnails" | "previews",
): Promise<UploadedImageAsset> {
  try {
    const result = await uploadBuffer(file.buffer, {
      folder: `pixelmart/products/${folder}`,
      resource_type: "image",
      type: "upload",
    });

    return {
      key: result.public_id,
      url: result.secure_url,
      name: file.originalname,
    };
  } catch {
    throw new HttpError(502, "Failed to upload product image.");
  }
}

export async function uploadProductFile(
  file: Express.Multer.File,
): Promise<UploadedFileAsset> {
  try {
    const result = await uploadBuffer(file.buffer, {
      folder: "pixelmart/products/files",
      resource_type: "raw",
      type: "authenticated",
      use_filename: true,
      unique_filename: true,
    });

    return {
      key: result.public_id,
      originalName: file.originalname,
      size: file.size,
      mimeType: file.mimetype,
    };
  } catch {
    throw new HttpError(502, "Failed to upload product file.");
  }
}

export async function deleteCloudinaryImage(publicId: string): Promise<void> {
  try {
    await cloudinary.uploader.destroy(publicId, {
      resource_type: "image",
      type: "upload",
    });
  } catch (error) {
    // Best-effort cleanup; do not block the main request on cleanup failures.
    console.error("Failed to delete Cloudinary image asset.", error);
  }
}

export async function deleteCloudinaryFile(publicId: string): Promise<void> {
  try {
    await cloudinary.uploader.destroy(publicId, {
      resource_type: "raw",
      type: "authenticated",
    });
  } catch (error) {
    // Best-effort cleanup; do not block the main request on cleanup failures.
    console.error("Failed to delete Cloudinary file asset.", error);
  }
}

export async function cleanupUploadedImages(assets: UploadedImageAsset[]): Promise<void> {
  await Promise.all(assets.map((asset) => deleteCloudinaryImage(asset.key)));
}

export async function cleanupUploadedFiles(assets: UploadedFileAsset[]): Promise<void> {
  await Promise.all(assets.map((asset) => deleteCloudinaryFile(asset.key)));
}
