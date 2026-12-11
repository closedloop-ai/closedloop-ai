import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  agentRules: false,
  redirects: () =>
    Promise.resolve([
      {
        destination: "/storybook/index.html",
        permanent: false,
        source: "/storybook",
      },
    ]),
};

if (process.env.E2E_STANDALONE_BUILD === "1") {
  nextConfig.output = "standalone";
}

nextConfig.outputFileTracingRoot = path.join(import.meta.dirname, "..", "..");

export default nextConfig;
