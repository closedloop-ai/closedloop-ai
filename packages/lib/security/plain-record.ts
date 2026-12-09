// biome-ignore lint/performance/noBarrelFile: thin SSOT re-export shim — keeps the existing `@repo/lib/security/plain-record` import path stable while the implementation lives in `@repo/loops-api`.
export { isPlainRecord } from "@repo/loops-api/security/plain-record";
