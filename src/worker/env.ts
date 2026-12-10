export interface Env {
  DB: D1Database;
  BUCKET: R2Bucket;
  ASSETS: Fetcher;
  // optional overrides for the storage page (defaults are the Cloudflare free-plan limits)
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
  canUpload: boolean; // admins, or members an admin has allowed to upload
}

export type AppEnv = {
  Bindings: Env;
  Variables: { user: AuthUser; sessionHash: string };
};
