import path from "node:path";
import {
  automaticJsx,
  pinnedReporters,
  resolveLaneWorkers,
  shardFromEnv,
} from "@repo/vitest-config";
import { defineConfig } from "vitest/config";

export default defineConfig({
  oxc: automaticJsx(),
  test: {
    reporters: pinnedReporters(),
    maxWorkers: resolveLaneWorkers(),
    ...shardFromEnv(),
  },
  resolve: {
    alias: {
      "@/.source/server": path.resolve(
        import.meta.dirname,
        "./__tests__/support/docs-source.ts"
      ),
      "@": path.resolve(import.meta.dirname, "./"),
      // ISS-9276: `packages/design-system` imports ITSELF by name
      // (`@repo/design-system/lib/utils` inside its own `components/ui/*`), and
      // the package has neither a self-link nor an `exports` map — Next's
      // bundler resolves that from the workspace root, Vite does not. Without
      // this, any suite rendering a component that reaches the design system
      // dies on `Cannot find package '@repo/design-system/lib/utils'`.
      "@closedloop-ai/design-system": path.resolve(
        import.meta.dirname,
        "../../packages/design-system"
      ),
      "@repo/design-system": path.resolve(
        import.meta.dirname,
        "../../packages/design-system"
      ),
      "@posthog/next": path.resolve(
        import.meta.dirname,
        "./vitest-mocks/posthog-next.tsx"
      ),
    },
  },
});
