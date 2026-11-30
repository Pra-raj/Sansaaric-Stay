/**
 * There is no backend for profile photos yet, so a photo is kept in this
 * browser only, under a key scoped to the user id. Every storage access is
 * wrapped: private-mode browsers can throw on both read and write.
 */

const KEY_PREFIX = "sansaaric-profile-photo:";
const MAX_STORED_BYTES = 1024 * 1024; // 1 MB after the client-side resize
const MAX_SOURCE_BYTES = 10 * 1024 * 1024; // never decode an enormous file
const PHOTO_SIZE = 256;
const ALLOWED_TYPES = ["image/jpeg", "image/png", "image/webp"];

function storageKey(userId: string): string {
  return `${KEY_PREFIX}${userId}`;
}

export function loadProfilePhoto(userId?: string): string | null {
  if (!userId || typeof window === "undefined") return null;
  try {
    const value = localStorage.getItem(storageKey(userId));
    return value && value.startsWith("data:image/") ? value : null;
  } catch {
    return null;
  }
}

export function saveProfilePhoto(userId: string, dataUrl: string): boolean {
  if (!userId || typeof window === "undefined") return false;
  // A data URL carries 4 characters per 3 bytes; approximate the decoded size.
  if (dataUrl.length * 0.75 > MAX_STORED_BYTES) return false;
  try {
    localStorage.setItem(storageKey(userId), dataUrl);
    return true;
  } catch {
    return false;
  }
}

export function removeProfilePhoto(userId: string): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem(storageKey(userId));
  } catch {
    // Storage blocked: nothing to remove.
  }
}

/** Reads the chosen image, draws it into a 256 px square and returns a JPEG. */
export function resizeProfilePhoto(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!ALLOWED_TYPES.includes(file.type)) {
      reject(new Error("Choose a JPG, PNG or WebP image."));
      return;
    }
    if (file.size > MAX_SOURCE_BYTES) {
      reject(new Error("That image is too large — choose one under 10 MB."));
      return;
    }

    const url = URL.createObjectURL(file);
    const image = new Image();

    image.onload = () => {
      URL.revokeObjectURL(url);
      const canvas = document.createElement("canvas");
      canvas.width = PHOTO_SIZE;
      canvas.height = PHOTO_SIZE;
      const context = canvas.getContext("2d");
      if (!context) {
        reject(new Error("Couldn't process that image."));
        return;
      }

      // Centre-crop to a square so the avatar never looks stretched.
      const side = Math.min(image.width, image.height);
      const sx = (image.width - side) / 2;
      const sy = (image.height - side) / 2;
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, PHOTO_SIZE, PHOTO_SIZE);
      context.drawImage(image, sx, sy, side, side, 0, 0, PHOTO_SIZE, PHOTO_SIZE);

      const dataUrl = canvas.toDataURL("image/jpeg", 0.82);
      if (dataUrl.length * 0.75 > MAX_STORED_BYTES) {
        reject(new Error("That image is still too large after resizing."));
        return;
      }
      resolve(dataUrl);
    };

    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Couldn't read that image."));
    };

    image.src = url;
  });
}
