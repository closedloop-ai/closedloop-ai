import type { ComputeTarget } from "@repo/api/src/types/compute-target";

export function makeComputeTarget(
  overrides: Partial<ComputeTarget> = {}
): ComputeTarget {
  return {
    id: "target-1",
    organizationId: "org-1",
    userId: "user-1",
    machineName: "machine-1",
    platform: "darwin",
    capabilities: {},
    supportedOperations: [],
    lastSeenAt: new Date(),
    isOnline: true,
    isSharedWithOrg: false,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}
