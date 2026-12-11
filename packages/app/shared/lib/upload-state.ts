export const SessionUploadState = {
  LocalOnly: "local-only",
  Uploading: "uploading",
  Shared: "shared",
  Failed: "failed",
} as const;
export type SessionUploadState =
  (typeof SessionUploadState)[keyof typeof SessionUploadState];

export const SESSION_UPLOAD_STATE_TONE = {
  [SessionUploadState.LocalOnly]: "muted",
  [SessionUploadState.Uploading]: "info",
  [SessionUploadState.Shared]: "success",
  [SessionUploadState.Failed]: "danger",
} as const;
