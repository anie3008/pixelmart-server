import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeWebReadableStream } from "node:stream/web";
import type { Response as ExpressResponse } from "express";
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

const DOWNLOAD_URL_TTL_SECONDS = 5 * 60;
const UPSTREAM_TIMEOUT_MS = 30_000;

/**
 * Generates a genuinely time-limited (5-minute) signed Cloudinary download URL
 * for a raw/authenticated asset. Used only server-side; never returned to clients.
 */
function createPrivateDownloadUrl(publicId: string): string {
  const expiresAt = Math.floor(Date.now() / 1000) + DOWNLOAD_URL_TTL_SECONDS;
  return cloudinary.utils.private_download_url(publicId, "", {
    expires_at: expiresAt,
    resource_type: "raw",
    type: "authenticated",
    attachment: true,
  });
}

function buildContentDisposition(originalName: string): string {
  const asciiFallback = originalName
    .replace(/[^\x20-\x7E]/g, "_")
    .replace(/["\\]/g, "_");
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(originalName)}`;
}

export async function streamPrivateProductFile(
  asset: Pick<UploadedFileAsset, "key" | "originalName" | "mimeType">,
  res: ExpressResponse,
): Promise<void> {
  let upstream: globalThis.Response;
  try {
    upstream = await fetch(createPrivateDownloadUrl(asset.key), {
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
  } catch {
    throw new HttpError(502, "Failed to retrieve download file.");
  }

  if (!upstream.ok || !upstream.body) {
    await upstream.body?.cancel().catch(() => undefined);
    if (upstream.status === 404) {
      throw new HttpError(404, "Requested file was not found.");
    }
    throw new HttpError(502, "Failed to retrieve download file.");
  }

  res.status(200);
  res.setHeader("Content-Type", asset.mimeType || "application/octet-stream");
  res.setHeader("Content-Disposition", buildContentDisposition(asset.originalName));
  res.setHeader("Cache-Control", "private, no-store");
  const contentLength = upstream.headers.get("content-length");
  if (contentLength) {
    res.setHeader("Content-Length", contentLength);
  }

  try {
    await pipeline(
      Readable.fromWeb(upstream.body as unknown as NodeWebReadableStream),
      res as unknown as NodeJS.WritableStream,
    );
  } catch {
    // Client disconnected or the upstream transfer failed after headers were sent.
    if (!res.destroyed) {
      res.destroy();
    }
  }
}

export async function cleanupUploadedImages(assets: UploadedImageAsset[]): Promise<void> {
  await Promise.all(assets.map((asset) => deleteCloudinaryImage(asset.key)));
}

export async function cleanupUploadedFiles(assets: UploadedFileAsset[]): Promise<void> {
  await Promise.all(assets.map((asset) => deleteCloudinaryFile(asset.key)));
}
