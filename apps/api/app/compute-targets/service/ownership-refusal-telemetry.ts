import type { SyncLane } from "@closedloop-ai/telemetry-contract/sync";
import { withDb } from "@repo/database";
import { log } from "@repo/observability/log";
import type { AuthContext } from "@/lib/auth/with-auth";

export async function reportComputeTargetOwnershipRefusal(input: {
  lane: SyncLane;
  computeTargetId: string;
  organizationId: string;
  userId: string;
  authMethod?: AuthContext["authMethod"];
}): Promise<void> {
  const admitted = ownershipRefusalThrottle.admit(
    input.organizationId,
    [
      input.organizationId,
      input.computeTargetId,
      input.lane,
      input.authMethod ?? "",
    ].join(":"),
    Date.now()
  );
  if (admitted === null) {
    return;
  }
  const { target, readFailed } = await readTargetOwner(input.computeTargetId);
  log.warn(COMPUTE_TARGET_OWNERSHIP_REFUSED_EVENT, {
    ...admitted,
    lane: input.lane,
    computeTargetId: input.computeTargetId,
    organizationId: input.organizationId,
    userId: input.userId,
    ...(input.authMethod ? { authMethod: input.authMethod } : {}),
    targetOrganizationId: target?.organizationId ?? null,
    targetUserId: target?.userId ?? null,
    classification: readFailed
      ? ComputeTargetOwnershipRefusalClassification.Unknown
      : classifyOwnershipRefusal(input, target),
  });
}

export const COMPUTE_TARGET_OWNERSHIP_REFUSED_EVENT =
  "compute_target.ownership_refused" as const;

export const ComputeTargetOwnershipRefusalClassification = {
  TargetOrgMismatch: "target_org_mismatch",
  TargetUserMismatch: "target_user_mismatch",
  TargetMissing: "target_missing",
  TargetCloudSentinel: "target_cloud_sentinel",
  Unknown: "unknown",
} as const;
export type ComputeTargetOwnershipRefusalClassification =
  (typeof ComputeTargetOwnershipRefusalClassification)[keyof typeof ComputeTargetOwnershipRefusalClassification];

type TargetOwner = {
  organizationId: string;
  userId: string;
  isCloudSentinel: boolean;
};

async function readTargetOwner(
  computeTargetId: string
): Promise<{ target: TargetOwner | null; readFailed: boolean }> {
  try {
    const target = await withDb((db) =>
      db.computeTarget.findUnique({
        where: { id: computeTargetId },
        select: { organizationId: true, userId: true, isCloudSentinel: true },
      })
    );
    return { target, readFailed: false };
  } catch {
    return { target: null, readFailed: true };
  }
}

function classifyOwnershipRefusal(
  caller: { organizationId: string; userId: string },
  target: TargetOwner | null
): ComputeTargetOwnershipRefusalClassification {
  if (!target) {
    return ComputeTargetOwnershipRefusalClassification.TargetMissing;
  }
  if (target.userId !== caller.userId) {
    return ComputeTargetOwnershipRefusalClassification.TargetUserMismatch;
  }
  if (target.organizationId !== caller.organizationId) {
    return ComputeTargetOwnershipRefusalClassification.TargetOrgMismatch;
  }
  if (target.isCloudSentinel) {
    return ComputeTargetOwnershipRefusalClassification.TargetCloudSentinel;
  }
  return ComputeTargetOwnershipRefusalClassification.Unknown;
}

const REFUSAL_EMISSION_WINDOW_MS = 60_000;
const REFUSAL_EMISSION_MAX_KEYS = 1000;
const REFUSAL_EMISSION_ORG_BUDGET = 20;

type EmissionWindow = { windowStartedAt: number; suppressed: number };
type OrgBudgetWindow = EmissionWindow & { emitted: number };
type AdmittedEmission = { suppressedCount: number; orgSuppressedCount: number };

function createEmissionThrottle() {
  const keyWindows = new Map<string, EmissionWindow>();
  const orgWindows = new Map<string, OrgBudgetWindow>();
  return {
    admit(org: string, key: string, now: number): AdmittedEmission | null {
      const open = keyWindows.get(key);
      if (open && isOpen(open, now)) {
        open.suppressed += 1;
        return null;
      }
      const budget = currentOrgWindow(orgWindows, org, now);
      if (budget.emitted >= REFUSAL_EMISSION_ORG_BUDGET) {
        budget.suppressed += 1;
        return null;
      }
      budget.emitted += 1;
      const orgSuppressedCount = budget.suppressed;
      budget.suppressed = 0;
      setCapped(keyWindows, key, { windowStartedAt: now, suppressed: 0 });
      return { suppressedCount: open?.suppressed ?? 0, orgSuppressedCount };
    },
    reset(): void {
      keyWindows.clear();
      orgWindows.clear();
    },
  };
}

function isOpen(window: EmissionWindow, now: number): boolean {
  return now - window.windowStartedAt < REFUSAL_EMISSION_WINDOW_MS;
}

function currentOrgWindow(
  orgWindows: Map<string, OrgBudgetWindow>,
  org: string,
  now: number
): OrgBudgetWindow {
  const existing = orgWindows.get(org);
  if (existing && isOpen(existing, now)) {
    return existing;
  }
  const fresh: OrgBudgetWindow = {
    windowStartedAt: now,
    emitted: 0,
    suppressed: existing?.suppressed ?? 0,
  };
  setCapped(orgWindows, org, fresh);
  return fresh;
}

function setCapped<T>(map: Map<string, T>, key: string, value: T): void {
  map.delete(key);
  if (map.size >= REFUSAL_EMISSION_MAX_KEYS) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) {
      map.delete(oldest);
    }
  }
  map.set(key, value);
}

const ownershipRefusalThrottle = createEmissionThrottle();

export function resetOwnershipRefusalEmissionWindowsForTest(): void {
  ownershipRefusalThrottle.reset();
}
