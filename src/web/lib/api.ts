export class ApiError extends Error {
  constructor(public status: number, message: string, public data?: any) { super(message); }
}

export async function api<T = any>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { json, ...rest } = init;
  const res = await fetch(path, {
    credentials: "same-origin",
    ...rest,
    headers: { ...(json !== undefined ? { "content-type": "application/json" } : {}), ...rest.headers },
    body: json !== undefined ? JSON.stringify(json) : rest.body,
  });
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error ?? res.statusText, data);
  return data as T;
}

export interface User {
  id: string; email: string; name: string | null; role: "admin" | "member"; mustChangePassword: boolean; premium: boolean; canUpload: boolean;
}
export interface BundleEntry {
  ref: string; kind: "bundle" | "series"; title: string; description: string | null;
  visibility?: "public" | "premium" | "private";
  count: number; authors: string[]; memberIds: string[];
  covers: { id: string; title: string; hasCover: boolean }[];
  addedAt: number; finished: number; started: number; nextBookId: string | null; percent: number;
}
export interface BundleLink {
  ref: string; kind: "bundle" | "series"; title: string; label: string | null; index: number; total: number;
  prevId: string | null; nextId: string | null; prevTitle: string | null; nextTitle: string | null; nextLabel: string | null;
}
export interface Book {
  id: string; title: string; authors: string[]; series: string | null; seriesIndex: number | null;
  description: string | null; language: string | null; publisher: string | null;
  format: "epub" | "mobi" | "azw3" | "pdf"; sizeBytes: number; hasCover: boolean; addedAt: number; percent?: number; visibility?: "public" | "premium" | "private";
  uploader?: { id: string; name: string } | null; canEdit?: boolean; // only on the single-book response
}
