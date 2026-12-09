// biome-ignore lint/performance/noBarrelFile: thin SSOT re-export shim — keeps the existing `@repo/lib/security/proto-safe-record` import path stable while the implementation lives in `@repo/loops-api`.
export { protoSafeRecord } from "@repo/loops-api/security/proto-safe-record";
