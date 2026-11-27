import { api } from "./api.js";
/** Uploads one image (JPEG, PNG or WebP, max 5 MB). The API re-encodes it and strips EXIF. Returns the storage key. */
export async function uploadImage(file) {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) throw new Error("Use a JPEG, PNG or WebP image.");
  if (file.size > 5 * 1024 * 1024) throw new Error("Images must be 5 MB or smaller.");
  const fd = new FormData();
  fd.append("file", file);
  const r = await api("/uploads", { body: fd });
  return r.key;
}
