import path from "node:path";
import babel from "@rolldown/plugin-babel";
import tailwindcss from "@tailwindcss/vite";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import { type Alias as AliasEntry, defineConfig, type Plugin } from "vite";
import { trustedLabelPlugin } from "../../scripts/analytics/trusted-label-transform.mjs";
import { CONTENT_SECURITY_POLICY_META } from "./src/shared/content-security-policy.ts";
import { isProfilingRendererBuildEnabled } from "./src/shared/profiling.ts";

const reactProfilingAliasEntries: AliasEntry[] =
  isProfilingRendererBuildEnabled(process.env)
    ? [{ find: /^react-dom\/client$/, replacement: "react-dom/profiling" }]
    : [];

function stripCrossorigin(): Plugin {
  return {
    name: "strip-crossorigin",
    transformIndexHtml: {
      order: "post",
      handler(html) {
        return html.replace(/\s+crossorigin(=["'][^"']*["'])?/g, "");
      },
    },
  };
}

function injectContentSecurityPolicyMeta(): Plugin {
  return {
    name: "inject-csp-meta",
    apply: "build",
    transformIndexHtml: {
      order: "pre",
      handler(html) {
        if (!html.includes("</head>")) {
          throw new Error(
            "inject-csp-meta: no </head> found in index.html; cannot inject the CSP meta tag"
          );
        }
        const meta = `<meta content="${CONTENT_SECURITY_POLICY_META}" http-equiv="Content-Security-Policy">`;
        return html.replace("</head>", `    ${meta}\n  </head>`);
      },
    },
  };
}

export default defineConfig({
  root: "src/renderer",
  base: "./",
  plugins: [
    trustedLabelPlugin(),
    tailwindcss(),
    react(),
    babel({ presets: [reactCompilerPreset({ target: "19" })] }),
    stripCrossorigin(),
    injectContentSecurityPolicyMeta(),
  ],
  resolve: {
    alias: [
      ...reactProfilingAliasEntries,
      { find: "@", replacement: path.resolve("src/renderer") },
      {
        find: /^@repo\/observability\/log$/,
        replacement: path.resolve(
          "src/renderer/shared/observability-log-stub.ts"
        ),
      },
      { find: "@repo/api", replacement: path.resolve("../../packages/api") },
      { find: "@repo/app", replacement: path.resolve("../../packages/app") },
      { find: "@repo/lib", replacement: path.resolve("../../packages/lib") },
      {
        find: "@repo/analytics",
        replacement: path.resolve("../../packages/analytics"),
      },
      {
        find: "@closedloop-ai/design-system",
        replacement: path.resolve("../../packages/design-system"),
      },
    ],
  },
  build: {
    outDir: path.resolve("dist/renderer"),
    emptyOutDir: true,
    sourcemap: true,
    chunkSizeWarningLimit: 1000,
    rollupOptions: {
      input: path.resolve("src/renderer/design-system/index.html"),
      onLog(level, log) {
        if (
          level === "warn" &&
          log.code === "MODULE_LEVEL_DIRECTIVE" &&
          log.message.includes("use client")
        ) {
          return;
        }
      },
      output: {
        manualChunks(id) {
          if (
            id.includes("recharts") ||
            id.includes("d3-") ||
            id.includes("d3/")
          ) {
            return "vendor-charts";
          }
          if (id.includes("lucide-react")) {
            return "vendor-icons";
          }
          if (id.includes("radix-ui") || id.includes("@radix-ui")) {
            return "vendor-radix";
          }
          if (id.includes("@closedloop-ai/design-system")) {
            return "vendor-ds";
          }
        },
      },
    },
  },
});
