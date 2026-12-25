export interface Env {
  DB: D1Database;
  BUCKET: R2Bucket;
  ASSETS: Fetcher;
  CF_VERSION_METADATA?: { id: string; tag?: string; timestamp?: string }; // which deploy is running (shown in the footer)
  IMAGES?: ImagesBinding; // turns covers into JPEG for link previews; without it the cover is sent as it is
  // optional overrides for the storage page (defaults are the Cloudflare free-plan limits)
  // optional keys for the metadata lookup (wrangler secret put ...); without it only Open Library is used
  GOOGLE_BOOKS_KEY?: string;
  GEMINI_API_KEY?: string; // admin-only AI covers (wrangler secret put GEMINI_API_KEY)
  GEMINI_IMAGE_MODEL?: string; // optional: override the image model
  GEMINI_TEXT_MODEL?: string; // optional: override the model that writes descriptions
  GEMINI_TOOLKIT_MODEL?: string; // optional: override the model the admin toolkit uses to lay out PDFs
  R2_QUOTA_GB?: string;
  D1_QUOTA_MB?: string;
}

export interface AuthUser {
  id: string;
  email: string;
  name: string | null;
  role: "admin" | "member";
  mustChangePassword: boolean;
  premium: boolean;
  canUpload: boolean; // admins, members an admin has allowed to upload, or everyone while open uploads are on
  guest?: { linkId: string; bookId: string; browse: boolean }; // a guest: reads one shared book; with `browse` also sees the public catalogue, but opens nothing else
  globalUploads: boolean; // the admin's "allow uploads for everyone" switch (experimental)
}

export type AppEnv = {
  Bindings: Env;
  Variables: { user: AuthUser; sessionHash: string; booksV: string };
};
