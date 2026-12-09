import { defaults, type Options } from "@nosecone/next";

// biome-ignore lint/performance/noBarrelFile: re-exporting security middleware
export { createMiddleware as securityMiddleware } from "@nosecone/next";

export const noseconeOptions: Options = {
  ...defaults,
  contentSecurityPolicy: false,
  crossOriginEmbedderPolicy: {
    policy: "credentialless",
  },
};
