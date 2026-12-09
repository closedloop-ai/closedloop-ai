import type { CustomScheme } from "electron";

export const APP_SCHEME = "app" as const;

export const APP_RENDERER_HOST = "renderer" as const;

export const APP_RENDERER_ORIGIN =
  `${APP_SCHEME}://${APP_RENDERER_HOST}` as const;

export const APP_SCHEME_PRIVILEGES: CustomScheme = {
  scheme: APP_SCHEME,
  privileges: {
    standard: true,
    secure: true,
    supportFetchAPI: true,
    corsEnabled: true,
    stream: true,
  },
};
