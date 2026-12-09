import path from "node:path";

const sharedPlatformSrc = path.resolve(
  import.meta.dirname,
  "../../packages/shared-platform/src"
);

export const sharedPlatformAliases: Record<string, string> = {
  "@closedloop-ai/shared-platform/detection-store": path.join(
    sharedPlatformSrc,
    "detection-store.ts"
  ),
  "@repo/shared-platform/detection-store": path.join(
    sharedPlatformSrc,
    "detection-store.ts"
  ),
  "@closedloop-ai/shared-platform/gateway-probe": path.join(
    sharedPlatformSrc,
    "gateway-probe.ts"
  ),
  "@repo/shared-platform/gateway-probe": path.join(
    sharedPlatformSrc,
    "gateway-probe.ts"
  ),
  "@closedloop-ai/shared-platform/types": path.join(
    sharedPlatformSrc,
    "types.ts"
  ),
  "@repo/shared-platform/types": path.join(sharedPlatformSrc, "types.ts"),
};
