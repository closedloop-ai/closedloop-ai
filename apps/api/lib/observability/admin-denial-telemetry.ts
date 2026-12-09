import { log } from "@repo/observability/log";
import type { OrgAdminDenialReason } from "@/lib/auth/org-admin-denial";
import {
  EmissionRollupCause,
  FixedWindowEmissionThrottle,
} from "@/lib/observability/fixed-window-emission-throttle";

export const ORG_ADMIN_GATE_DENIED_EVENT = "org_admin_gate_denied";

export const OrgAdminGate = {
  AdminOnlyField: "admin_only_field",
  SlugChange: "slug_change",
  FrustrationSetting: "frustration_setting",
} as const;
export type OrgAdminGate = (typeof OrgAdminGate)[keyof typeof OrgAdminGate];

type GateSite = {
  method: "PUT" | "DELETE";
  route: string;
};

const ORG_ADMIN_GATE_SITES: Record<OrgAdminGate, GateSite> = {
  [OrgAdminGate.AdminOnlyField]: {
    method: "PUT",
    route: "/organizations/[id]",
  },
  [OrgAdminGate.SlugChange]: { method: "PUT", route: "/organizations/[id]" },
  [OrgAdminGate.FrustrationSetting]: {
    method: "PUT",
    route: "/settings/frustration",
  },
};

const KEY_DELIMITER = "|";

type OrgAdminDenialScope = {
  clerkOrgId: string;
  gate: OrgAdminGate;
  reason: OrgAdminDenialReason;
};

export type OrgAdminDenialContext = OrgAdminDenialScope & {
  clerkUserId: string;
  fields?: readonly string[];
};

export const orgAdminDenialThrottle =
  new FixedWindowEmissionThrottle<OrgAdminDenialScope>({
    onFlush: (scope, suppressedCount, cause) =>
      emitAggregate(scope, suppressedCount, cause),
  });

export function reportOrgAdminDenial(context: OrgAdminDenialContext): void {
  const scope: OrgAdminDenialScope = {
    clerkOrgId: context.clerkOrgId,
    gate: context.gate,
    reason: context.reason,
  };

  try {
    const decision = orgAdminDenialThrottle.record(
      buildKey(scope),
      scope,
      Date.now()
    );
    if (decision.flushedSuppressedCount > 0) {
      emitAggregate(
        scope,
        decision.flushedSuppressedCount,
        EmissionRollupCause.Window
      );
    }
    if (!decision.emit) {
      return;
    }
    log.warn(ORG_ADMIN_GATE_DENIED_EVENT, {
      ...scope,
      ...ORG_ADMIN_GATE_SITES[scope.gate],
      clerkUserId: context.clerkUserId,
      ...(context.fields === undefined ? {} : { fields: context.fields }),
      occurrences: 1,
    });
  } catch (error) {
    log.warn("[org-admin-gate] Failed to report an admin denial", {
      event: ORG_ADMIN_GATE_DENIED_EVENT,
      clerkOrgId: context.clerkOrgId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

export function drainOrgAdminDenials(now: number = Date.now()): void {
  try {
    orgAdminDenialThrottle.drainExpired(now);
  } catch (error) {
    log.warn("[org-admin-gate] Failed to drain suppressed admin denials", {
      event: ORG_ADMIN_GATE_DENIED_EVENT,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

function buildKey(scope: OrgAdminDenialScope): string {
  return [scope.clerkOrgId, scope.gate, scope.reason].join(KEY_DELIMITER);
}

function emitAggregate(
  scope: OrgAdminDenialScope,
  occurrences: number,
  flushedBy: EmissionRollupCause
): void {
  log.warn(ORG_ADMIN_GATE_DENIED_EVENT, {
    ...scope,
    ...ORG_ADMIN_GATE_SITES[scope.gate],
    occurrences,
    aggregated: true,
    flushedBy,
  });
}
