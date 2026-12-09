// biome-ignore lint/performance/noBarrelFile: thin SSOT re-export shim — keeps the existing `@repo/observability/truncate-utf8` import path stable while the implementation lives in `@repo/loops-api`.
export { truncateUtf8 } from "@closedloop-ai/loops-api/observability/truncate-utf8";
