/**
 * Browser-only helper: turn a picked photo/signature file into a compressed
 * base64 data URL that fits the server's attachment cap (~1.8MB per image).
 *
 * Certificate applications send attachments as JSON, so we shrink the image on
 * the canvas instead of uploading a binary — that keeps the payload small enough
 * for serverless deployments (no filesystem writes needed).
 */

const ACCEPTED_TYPES = ["image/png", "image/jpeg", "image/jpg", "image/webp"];
/**
 * iPhones shoot HEIC/HEIF by default and report it inconsistently (sometimes
 * an empty MIME type). We accept it and let the browser try to decode it —
 * Safari can, Chrome on Android generally cannot, in which case the caller
 * gets an actionable error instead of a dead end.
 */
const HEIC_TYPES = ["image/heic", "image/heif"];
const HEIC_EXTENSIONS = [".heic", ".heif"];
/** Matches MAX_ATTACHMENT_CHARS in server/routes/certificates.ts (2.5M chars). */
const DEFAULT_MAX_DATA_URL_LENGTH = 2_000_000;

export interface CompressImageOptions {
  /** Longest edge of the output image in pixels. */
  maxDimension?: number;
  /** Starting JPEG quality (0–1); lowered progressively until the cap fits. */
  quality?: number;
  maxDataUrlLength?: number;
}

export function isSupportedImageFile(file: File): boolean {
  const type = String(file?.type || "").toLowerCase();
  if (ACCEPTED_TYPES.includes(type) || HEIC_TYPES.includes(type)) return true;
  // Some older browsers and scanner apps report an empty MIME type — fall
  // back to the file extension instead of rejecting a valid photo.
  if (!type) {
    const name = String((file as any)?.name || "").toLowerCase();
    return (
      HEIC_EXTENSIONS.some((ext) => name.endsWith(ext)) ||
      [".png", ".jpg", ".jpeg", ".webp"].some((ext) => name.endsWith(ext))
    );
  }
  return false;
}

export function isHeicFile(file: File): boolean {
  const type = String(file?.type || "").toLowerCase();
  if (HEIC_TYPES.includes(type)) return true;
  const name = String((file as any)?.name || "").toLowerCase();
  return HEIC_EXTENSIONS.some((ext) => name.endsWith(ext));
}

function loadImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Could not read that image file."));
    image.src = dataUrl;
  });
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Could not read that image file."));
    reader.readAsDataURL(file);
  });
}

function drawToJpeg(
  image: HTMLImageElement,
  maxDimension: number,
  quality: number,
): { dataUrl: string; width: number; height: number } {
  const scale = Math.min(1, maxDimension / Math.max(image.width, image.height));
  const width = Math.max(1, Math.round(image.width * scale));
  const height = Math.max(1, Math.round(image.height * scale));

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Your browser could not process that image.");

  // White background so transparent PNGs do not turn black in the JPEG output.
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, width, height);
  context.drawImage(image, 0, 0, width, height);

  return { dataUrl: canvas.toDataURL("image/jpeg", quality), width, height };
}

/**
 * Compresses an image file into a JPEG data URL small enough for the API.
 * Throws a user-friendly Error when the file cannot be used.
 */
export async function compressImageFile(
  file: File,
  options: CompressImageOptions = {},
): Promise<string> {
  if (!isSupportedImageFile(file)) {
    throw new Error("Please choose a PNG, JPG or WEBP image.");
  }

  const maxDataUrlLength =
    options.maxDataUrlLength ?? DEFAULT_MAX_DATA_URL_LENGTH;
  const sourceDataUrl = await readFileAsDataUrl(file);
  let image: HTMLImageElement;
  try {
    image = await loadImage(sourceDataUrl);
  } catch {
    // Most often an HEIC photo on a browser that cannot decode it.
    if (isHeicFile(file)) {
      throw new Error(
        "We could not read that iPhone photo. Switch Camera → Formats → Most Compatible and retake it, or choose a JPG instead.",
      );
    }
    throw new Error("Could not read that image file.");
  }

  let maxDimension = options.maxDimension ?? 1400;
  const qualitySteps = [options.quality ?? 0.75, 0.6, 0.5, 0.4];

  let smallest: string | null = null;
  for (let pass = 0; pass < 4; pass += 1) {
    for (const quality of qualitySteps) {
      const { dataUrl } = drawToJpeg(image, maxDimension, quality);
      if (dataUrl.length <= maxDataUrlLength) return dataUrl;
      if (!smallest || dataUrl.length < smallest.length) smallest = dataUrl;
    }
    maxDimension = Math.round(maxDimension * 0.75);
  }

  // Last resort: whatever we produced, as long as it fits the server cap.
  if (smallest && smallest.length <= 2_500_000) return smallest;
  throw new Error("That image is too large. Please choose a smaller photo.");
}
