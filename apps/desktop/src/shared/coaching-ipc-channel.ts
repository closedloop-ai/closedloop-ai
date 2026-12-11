export const CoachingIpcChannel = {
  Generate: "desktop:agent-coaching:generate",
  Install: "desktop:agent-coaching:install",
  GetPack: "desktop:agent-coaching:get-pack",
  InstallPack: "desktop:agent-coaching:install-pack",
} as const;

export type CoachingIpcChannel =
  (typeof CoachingIpcChannel)[keyof typeof CoachingIpcChannel];
