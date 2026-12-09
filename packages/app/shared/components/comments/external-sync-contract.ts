export type ExternalSyncProvider = "github" | "linear" | "google" | "other";

export type ExternalSyncRelationship = {
  href?: string;
  label: string;
  provider: ExternalSyncProvider;
  state?: "synced" | "syncing" | "error";
};
