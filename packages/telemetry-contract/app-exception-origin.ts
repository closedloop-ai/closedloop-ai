export const AppExceptionOrigin = {
  PreInit: "pre_init",
  Main: "main",
  Renderer: "renderer",
} as const;

export type AppExceptionOrigin =
  (typeof AppExceptionOrigin)[keyof typeof AppExceptionOrigin];
