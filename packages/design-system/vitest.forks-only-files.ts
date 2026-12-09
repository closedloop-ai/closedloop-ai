export const ForksOnlyReason = {
  UnforgeableWindow: "unforgeable-window",
  UnforgeableDocument: "unforgeable-document",
} as const;
export type ForksOnlyReason =
  (typeof ForksOnlyReason)[keyof typeof ForksOnlyReason];

export const FORKS_ONLY_FILES: Record<string, ForksOnlyReason> = {
  "__tests__/grid-table-v2-virtualized-rows-hydration.test.tsx":
    ForksOnlyReason.UnforgeableWindow,
  "__tests__/shared-primitives.test.tsx": ForksOnlyReason.UnforgeableDocument,
};
