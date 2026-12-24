export class ApiError extends Error {
  constructor(public status: number, message: string, public data?: any) { super(message); }
}

// An expired or revoked session must send the user to the sign-in screen from ANY page, not leave them
// staring at broken or "empty" pages. The auth provider registers the handler.
let onUnauthorized: (() => void) | null = null;
export const setUnauthorizedHandler = (fn: (() => void) | null) => { onUnauthorized = fn; };
export const notifyUnauthorized = () => onUnauthorized?.();

// Ids come from the address bar; refuse anything that tries to climb out of its API path ("/book/..%2F..").
const hasDotSegment = (path: string) => path.split("?")[0]!.split("/").some((seg) => { try { return decodeURIComponent(seg) === ".."; } catch { return true; } });

export async function api<T = any>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  if (hasDotSegment(path)) throw new ApiError(400, "Invalid link");
  const { json, ...rest } = init;
  const res = await fetch(path, {
    credentials: "same-origin",
    ...rest,
    headers: { ...(json !== undefined ? { "content-type": "application/json" } : {}), ...rest.headers },
    body: json !== undefined ? JSON.stringify(json) : rest.body,
  });
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && !path.startsWith("/api/auth/")) onUnauthorized?.();
    throw new ApiError(res.status, data.error ?? res.statusText, data);
  }
  return data as T;
}

export interface User {
  id: string; email: string; name: string | null; role: "admin" | "member"; mustChangePassword: boolean; premium: boolean; canUpload: boolean; globalUploads?: boolean; guest?: { linkId: string; bookId: string; browse: boolean };
}
export interface BundleEntry {
  ref: string; kind: "bundle" | "series"; title: string; description: string | null;
  visibility?: "public" | "premium" | "private";
  count: number; authors: string[]; memberIds: string[];
  covers: { id: string; title: string; hasCover: boolean; coverV?: number }[];
  addedAt: number; finished: number; started: number; nextBookId: string | null; nextLabel: string | null; percent: number;
}
export interface BundleLink {
  ref: string; kind: "bundle" | "series"; title: string; label: string | null; index: number; total: number;
  prevId: string | null; nextId: string | null; prevTitle: string | null; nextTitle: string | null; nextLabel: string | null;
}
export interface Category { id: string; name: string; count?: number; sortOrder?: number }
export interface Book {
  id: string; title: string; authors: string[]; series: string | null; seriesIndex: number | null;
  description: string | null; language: string | null; publisher: string | null;
  format: "epub" | "mobi" | "azw3" | "pdf"; sizeBytes: number; hasCover: boolean; coverV?: number; twoPage?: boolean; recommended?: boolean; approved?: boolean; descriptionAi?: boolean; fileV?: number; myRating?: number | null; addedAt: number; percent?: number; visibility?: "public" | "premium" | "private";
  categories?: Category[]; authorIds?: Record<string, string>; uploader?: { id?: string; name: string } | null; canEdit?: boolean; // only on the single-book response
}

/** PUT a file with upload progress (fraction 0..1). */
export function putBlob(url: string, body: Blob, onProgress?: (p: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open("PUT", url);
    x.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
    x.onload = () => {
      if (x.status < 300) return resolve();
      let msg = x.statusText;
      try { msg = JSON.parse(x.responseText).error ?? msg; } catch { /* keep statusText */ }
      reject(new ApiError(x.status, msg));
    };
    x.onerror = () => reject(new Error("Network error"));
    x.send(body);
  });
}

/** Send an (already shrunk) cover image for a book. Raw bytes, not JSON. */
export async function putCover(bookId: string, image: Blob): Promise<void> {
  const res = await fetch(`/api/books/${bookId}/cover`, { method: "PUT", credentials: "same-origin", body: image });
  if (!res.ok) {
    let msg = res.statusText;
    try { msg = ((await res.json()) as { error?: string }).error ?? msg; } catch { /* keep statusText */ }
    throw new ApiError(res.status, msg);
  }
}
