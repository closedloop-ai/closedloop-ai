import { defineConfig } from "tsup";

export default defineConfig({
  entry: {
    "detection-store": "./src/detection-store.ts",
    "gateway-probe": "./src/gateway-probe.ts",
    "keyless-telemetry": "./src/keyless-telemetry.ts",
    "parse-env-ms": "./src/parse-env-ms.ts",
    types: "./src/types.ts",
    "otlp/decode-utilities": "./src/otlp/decode-utilities.ts",
    "otlp/posthog-product-signals": "./src/otlp/posthog-product-signals.ts",
    "otlp/proto-descriptor": "./src/otlp/proto-descriptor.ts",
    "otlp/trace-export-codec": "./src/otlp/trace-export-codec.ts",
  },
  format: ["esm", "cjs"],
  dts: true,
  clean: true,
  sourcemap: true,
  esbuildOptions(options) {
    options.jsx = "automatic";
  },
});
