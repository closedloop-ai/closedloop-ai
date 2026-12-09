export const PriorityUploadProjection = {
  Stored: "stored",
  PendingUpload: "pending_upload",
} as const;
export type PriorityUploadProjection =
  (typeof PriorityUploadProjection)[keyof typeof PriorityUploadProjection];
