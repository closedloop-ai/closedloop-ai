export const PrototypeStatus = {
  Draft: "draft",
  InProgress: "in-progress",
  ReadyForReview: "ready-for-review",
  HandedOff: "handed-off",
} as const;

export type PrototypeStatus =
  (typeof PrototypeStatus)[keyof typeof PrototypeStatus];
