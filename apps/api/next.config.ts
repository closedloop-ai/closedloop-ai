import path from "node:path";
import { config, withAnalyzer } from "@repo/next-config";
import { withLogging } from "@repo/observability/next-config";
import type { NextConfig } from "next";
import { env } from "@/env";
import { prismaCliTracingIncludes } from "@/lib/build/prisma-cli-tracing";

let nextConfig: NextConfig = withLogging(config);

nextConfig.typescript = { ignoreBuildErrors: true };

nextConfig.outputFileTracingRoot = path.join(import.meta.dirname, "..", "..");
nextConfig.outputFileTracingIncludes = {
  ...nextConfig.outputFileTracingIncludes,
  "/preview-schemas/ensure": [
    "../../packages/database/prisma/schema.prisma",
    "../../packages/database/prisma/migrations/**",
    "../../packages/database/prisma-runtime/**",
    ...prismaCliTracingIncludes(path.join(import.meta.dirname, "..", "..")),
  ],
};

nextConfig.serverExternalPackages = [
  ...(nextConfig.serverExternalPackages ?? []),
  "@aws-sdk/client-kms",
  "@aws-sdk/client-s3",
  "@aws-sdk/credential-provider-node",
  "@aws-sdk/s3-request-presigner",
  "@aws-sdk/rds-signer",
];

if (env.ANALYZE === "true") {
  nextConfig = withAnalyzer(nextConfig);
}

export default nextConfig;
