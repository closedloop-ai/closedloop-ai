export const RendererLifecycleIpcChannel = {
  RendererReady: "desktop:renderer-ready",
  RendererLiveDbIdle: "desktop:renderer-live-db-idle",
  RendererUserInput: "desktop:renderer-user-input",
} as const;

export type RendererLifecycleIpcChannel =
  (typeof RendererLifecycleIpcChannel)[keyof typeof RendererLifecycleIpcChannel];
