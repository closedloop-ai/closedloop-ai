export const ManagedKeyHintIpcChannel = {
  GetManagedKeyHintState: "desktop:get-managed-key-hint-state",
  DismissManagedKeyHint: "desktop:dismiss-managed-key-hint",
} as const;

export type ManagedKeyHintIpcChannel =
  (typeof ManagedKeyHintIpcChannel)[keyof typeof ManagedKeyHintIpcChannel];
