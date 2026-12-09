export const DirectoryScopeIpcChannel = {
  PickDirectory: "desktop:pick-directory-scope-entry",
} as const;
export type DirectoryScopeIpcChannel =
  (typeof DirectoryScopeIpcChannel)[keyof typeof DirectoryScopeIpcChannel];

export type DirectoryScopePickPayload = {
  path: string;
  label: string;
  unreadable: boolean;
  tccProtected: boolean;
};
