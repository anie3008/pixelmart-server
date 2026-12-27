import multer from "multer";
import { HttpError } from "../lib/httpError.ts";

const MAX_IMAGE_SIZE_BYTES = 5 * 1024 * 1024;
const MAX_FILE_SIZE_BYTES = 100 * 1024 * 1024;
const MAX_PREVIEW_IMAGES = 8;
const MAX_PRODUCT_FILES = 10;

const IMAGE_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
]);

const DOWNLOAD_EXTENSIONS = new Set([
  ".zip",
  ".pdf",
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".psd",
  ".ai",
  ".fig",
  ".tar",
  ".gz",
  ".tgz",
  ".rar",
  ".7z",
  ".txt",
  ".md",
  ".json",
  ".csv",
  ".doc",
  ".docx",
  ".xls",
  ".xlsx",
  ".ppt",
  ".pptx",
  ".mp3",
  ".wav",
  ".mp4",
  ".mov",
  ".svg",
  ".epub",
]);

function getExtension(filename: string): string {
  const dotIndex = filename.lastIndexOf(".");
  if (dotIndex === -1) {
    return "";
  }
  return filename.slice(dotIndex).toLowerCase();
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_FILE_SIZE_BYTES,
    files: 1 + MAX_PREVIEW_IMAGES + MAX_PRODUCT_FILES,
  },
  fileFilter: (_req, file, cb) => {
    if (file.fieldname === "thumbnail" || file.fieldname === "previewImages") {
      if (!IMAGE_MIME_TYPES.has(file.mimetype)) {
        cb(new HttpError(400, "Thumbnail and preview images must be JPEG, PNG, or WEBP images."));
        return;
      }
      cb(null, true);
      return;
    }

    if (file.fieldname === "files") {
      const ext = getExtension(file.originalname);
      if (!ext || !DOWNLOAD_EXTENSIONS.has(ext)) {
        cb(new HttpError(400, "One or more downloadable files have an unsupported file type."));
        return;
      }
      cb(null, true);
      return;
    }

    cb(new HttpError(400, `Unexpected upload field: ${file.fieldname}`));
  },
});

export const productUploadFields = upload.fields([
  { name: "thumbnail", maxCount: 1 },
  { name: "previewImages", maxCount: MAX_PREVIEW_IMAGES },
  { name: "files", maxCount: MAX_PRODUCT_FILES },
]);

export function getUploadedFiles(req: Express.Request): {
  thumbnail?: Express.Multer.File;
  previewImages: Express.Multer.File[];
  files: Express.Multer.File[];
} {
  const fileMap = (req.files ?? {}) as Record<string, Express.Multer.File[] | undefined>;
  const thumbnail = fileMap.thumbnail?.[0];
  const previewImages = fileMap.previewImages ?? [];
  const files = fileMap.files ?? [];

  if (thumbnail && thumbnail.size > MAX_IMAGE_SIZE_BYTES) {
    throw new HttpError(400, "Thumbnail image must be 5MB or smaller.");
  }

  for (const image of previewImages) {
    if (image.size > MAX_IMAGE_SIZE_BYTES) {
      throw new HttpError(400, "Each preview image must be 5MB or smaller.");
    }
  }

  for (const file of files) {
    if (file.size > MAX_FILE_SIZE_BYTES) {
      throw new HttpError(400, "Each downloadable file must be 100MB or smaller.");
    }
  }

  return { thumbnail, previewImages, files };
}

export const productUploadLimits = {
  maxImageSizeBytes: MAX_IMAGE_SIZE_BYTES,
  maxFileSizeBytes: MAX_FILE_SIZE_BYTES,
  maxPreviewImages: MAX_PREVIEW_IMAGES,
  maxProductFiles: MAX_PRODUCT_FILES,
};
