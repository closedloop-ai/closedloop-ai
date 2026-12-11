import { defineConfig } from "tsup";

export default defineConfig({
  entry: { "closedloop-mesh": "src/cli.ts" },
  format: ["cjs"],
  outExtension: () => ({ js: ".cjs" }),
  platform: "node",
  target: "node24",
  noExternal: [/^@repo\/api/, "zod"],
  banner: { js: "#!/usr/bin/env node" },
  dts: false,
  clean: true,
  sourcemap: false,
});
