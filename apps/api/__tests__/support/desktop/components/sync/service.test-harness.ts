import { AgentComponentKind } from "@repo/api/src/types/agent-component";
import { mocks } from "@/__tests__/support/desktop/components/sync/service.test-mocks";
import type { DesktopAgentComponentsPayload } from "@/lib/desktop-agent-sessions-schema";

export const ORG_ID = "org-sync-1";
export const USER_ID = "user-sync-1";
export const CLERK_USER_ID = "clerk-sync-1";
export const COMPUTE_TARGET_ID = "target-sync-1";

export type SyncedComponentInput = {
  externalId: string;
  componentKind: string;
  harness?: string | null;
  name?: string | null;
  componentKey?: string | null;
  version?: string | null;
  description?: string | null;
  sourceUrl?: string | null;
  installPath?: string | null;
  packId?: string | null;
  scope?: string | null;
  projectPath?: string | null;
  metadata?: Record<string, unknown> | null;
  content?: string | null;
  contentHash?: string | null;
  variants?: DesktopAgentComponentsPayload["components"][number]["variants"];
  resolvedState?: "resolved" | "unresolved" | "inaccessible" | "missing";
  firstSeenAt?: string | null;
  lastSeenAt?: string | null;
  uninstalledAt?: string | null;
  accessState?: "accessible" | "inaccessible" | null;
  scannedAt?: string | null;
};

export function buildComponent(
  overrides: Partial<SyncedComponentInput> = {}
): SyncedComponentInput {
  return {
    externalId: "skill::my-skill",
    componentKind: AgentComponentKind.Skill,
    harness: "claude",
    name: "My Skill",
    componentKey: "my-skill",
    version: null,
    description: null,
    sourceUrl: null,
    installPath: null,
    packId: null,
    scope: null,
    projectPath: null,
    metadata: null,
    content: null,
    contentHash: null,
    firstSeenAt: "2026-01-01T00:00:00.000Z",
    lastSeenAt: "2026-01-10T00:00:00.000Z",
    uninstalledAt: null,
    ...overrides,
  };
}

export function buildPayload(components: SyncedComponentInput[]) {
  return {
    schemaVersion: 1 as const,
    batchId: "11111111-1111-4111-8111-111111111111",
    syncMode: "incremental" as const,
    componentCount: components.length,
    components,
  };
}

export function buildInput(components: SyncedComponentInput[]) {
  return {
    clerkUserId: CLERK_USER_ID,
    computeTargetId: COMPUTE_TARGET_ID,
    organizationId: ORG_ID,
    payload: buildPayload(components) as never,
    userId: USER_ID,
  };
}

let upsertRowSeq = 0;

export function echoUpsertedRow(args: {
  where: {
    computeTargetId_componentKind_externalComponentId: {
      componentKind: string;
      externalComponentId: string;
    };
  };
  create: Record<string, unknown>;
  update: Record<string, unknown>;
}) {
  upsertRowSeq += 1;
  const key = args.where.computeTargetId_componentKind_externalComponentId;
  const create = args.create;
  return {
    id: `ac-${upsertRowSeq}`,
    organizationId: ORG_ID,
    componentKind: key.componentKind,
    externalComponentId: key.externalComponentId,
    name: (create.name as string | null) ?? null,
    componentKey: (create.componentKey as string | null) ?? null,
    description: (create.description as string | null) ?? null,
    contentHash: (create.contentHash as string | null) ?? null,
    updatedAt: new Date(
      key.externalComponentId === "skill::newer"
        ? "2026-02-02T00:00:00.000Z"
        : "2026-02-01T00:00:00.000Z"
    ),
    uninstalledAt: (create.uninstalledAt as Date | null) ?? null,
  };
}

export function installOwnedTarget() {
  upsertRowSeq = 0;
  mocks.findOwnedDeviceById.mockResolvedValue({ id: COMPUTE_TARGET_ID });
  mocks.upsert.mockImplementation((args) =>
    Promise.resolve(echoUpsertedRow(args))
  );
  mocks.versionUpsert.mockResolvedValue({});
  mocks.versionCreateMany.mockResolvedValue({ count: 0 });
  mocks.versionUpdateMany.mockResolvedValue({ count: 0 });
  mocks.versionUpdate.mockResolvedValue({});
  mocks.versionFindMany.mockResolvedValue([]);
  mocks.executeRaw.mockResolvedValue(0);
  mocks.registerDefinitionVersion.mockResolvedValue("definition-version-1");
  mocks.relinkActiveForComputeTarget.mockResolvedValue(0);
  mocks.componentFindMany.mockResolvedValue([]);
  mocks.componentFindUnique.mockResolvedValue(null);
  mocks.componentFindFirst.mockResolvedValue(null);
  mocks.usageFindFirst.mockResolvedValue(null);
  mocks.invocationFindFirst.mockResolvedValue(null);
  mocks.definitionVersionFindMany.mockResolvedValue([]);
  const db = {
    agentComponent: {
      findFirst: mocks.componentFindFirst,
      findMany: mocks.componentFindMany,
      findUnique: mocks.componentFindUnique,
      upsert: mocks.upsert,
    },
    agentComponentSessionUsage: { findFirst: mocks.usageFindFirst },
    agentComponentInvocation: { findFirst: mocks.invocationFindFirst },
    definitionVersion: { findMany: mocks.definitionVersionFindMany },
    agentComponentVersion: {
      findMany: mocks.versionFindMany,
      upsert: mocks.versionUpsert,
      update: mocks.versionUpdate,
      createMany: mocks.versionCreateMany,
      updateMany: mocks.versionUpdateMany,
    },
    $executeRaw: mocks.executeRaw,
  };
  const run = (callback: (db: unknown) => unknown) => callback(db);
  mocks.withDb.mockImplementation(run);
  mocks.withDb.tx.mockImplementation(run);
}
