import "server-only";

import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import { waitUntil } from "@vercel/functions";
import { runPostConnectObservedSync } from "@/app/integrations/github/post-connect-sync-service";
import {
  claimOrganizationRun,
  type OrganizationRunGateDefinition,
  releaseOrganizationRun,
} from "@/lib/organization-run-gate";

const LOG_PREFIX = "[insights/unmeasured-delivery-resync]";

export const UNMEASURED_DELIVERY_RESYNC_COOLDOWN_MS = 60 * 60 * 1000;

export const UNMEASURED_DELIVERY_RESYNC_LEASE_MS = 5 * 60 * 1000;

const UNMEASURED_DELIVERY_RESYNC_GATE: OrganizationRunGateDefinition = {
  settingsKey: "insightsUnmeasuredDeliveryResyncGate",
  lockName: "insights-unmeasured-delivery-resync",
  leaseMs: UNMEASURED_DELIVERY_RESYNC_LEASE_MS,
  cooldownMs: UNMEASURED_DELIVERY_RESYNC_COOLDOWN_MS,
  writeSubject: "Insights unmeasured-delivery resync gate write",
};

export function scheduleUnmeasuredDeliveryResync(organizationId: string): void {
  waitUntil(
    resyncUnmeasuredDelivery(organizationId).catch((error) => {
      log.warn(`${LOG_PREFIX} resync failed`, {
        organizationId,
        error: parseError(error),
      });
    })
  );
}

async function resyncUnmeasuredDelivery(organizationId: string): Promise<void> {
  const claim = await claimOrganizationRun(
    organizationId,
    UNMEASURED_DELIVERY_RESYNC_GATE
  );
  if (!claim.claimed) {
    return;
  }
  try {
    const summary = await runPostConnectObservedSync({ organizationId });
    log.info(`${LOG_PREFIX} resync completed`, { organizationId, ...summary });
  } finally {
    await releaseBestEffort(organizationId);
  }
}

async function releaseBestEffort(organizationId: string): Promise<void> {
  try {
    await releaseOrganizationRun(
      organizationId,
      UNMEASURED_DELIVERY_RESYNC_GATE
    );
  } catch (error) {
    log.warn(`${LOG_PREFIX} failed to release the resync gate`, {
      organizationId,
      error: parseError(error),
    });
  }
}
