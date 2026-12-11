import {
  DesktopClientAttributionHeader,
  DesktopUpdaterRingHeader,
  parseDesktopUpdaterComputeTargetId,
} from "@repo/api/src/types/desktop-client-attribution";
import { DesktopReleaseRing } from "@repo/api/src/types/desktop-release";
import { withDb } from "@repo/database";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import { env } from "@/env";

const UnknownComputeTargetTtlMs = 5 * 60_000;

export const UnknownComputeTargetMaxEntries = 2000;

export const DesktopUpdaterPerInstallCacheControl = "private, max-age=60";

export type DesktopUpdaterRingResolution = {
  ring: DesktopReleaseRing;
  perInstall: boolean;
};

const unknownComputeTargets = new Map<string, number>();

export const desktopUpdaterRingService = {
  async resolveRing(request: Request): Promise<DesktopUpdaterRingResolution> {
    const computeTargetId = parseDesktopUpdaterComputeTargetId(request.headers);
    if (computeTargetId === undefined) {
      return { ring: DesktopReleaseRing.General, perInstall: false };
    }
    return {
      ring: await resolveRingForComputeTarget(computeTargetId),
      perInstall: true,
    };
  },
};

export function desktopUpdaterRingHeaders(
  resolution: DesktopUpdaterRingResolution
): Record<string, string> {
  return {
    [DesktopUpdaterRingHeader]: resolution.ring,
    Vary: DesktopClientAttributionHeader.ComputeTargetId,
  };
}

export function resetDesktopUpdaterRingCacheForTests(): void {
  unknownComputeTargets.clear();
}

async function resolveRingForComputeTarget(
  computeTargetId: string
): Promise<DesktopReleaseRing> {
  const targetId = normalizeRingIdentifier(computeTargetId);
  if (internalRingAllowList(env.DESKTOP_INTERNAL_RING_TARGETS).has(targetId)) {
    return DesktopReleaseRing.Internal;
  }
  const now = Date.now();
  if (isKnownUnknownComputeTarget(targetId, now)) {
    return DesktopReleaseRing.General;
  }
  try {
    const computeTarget = await withDb((db) =>
      db.computeTarget.findUnique({
        where: { id: targetId },
        select: { organizationId: true },
      })
    );
    if (computeTarget === null) {
      rememberUnknownComputeTarget(targetId, now);
      return DesktopReleaseRing.General;
    }
    return internalRingAllowList(env.DESKTOP_INTERNAL_RING_ORGANIZATIONS).has(
      normalizeRingIdentifier(computeTarget.organizationId)
    )
      ? DesktopReleaseRing.Internal
      : DesktopReleaseRing.General;
  } catch (error) {
    log.warn("[desktop/updates] Ring lookup failed; serving the general ring", {
      error: parseError(error),
    });
    return DesktopReleaseRing.General;
  }
}

function internalRingAllowList(raw: string | undefined): ReadonlySet<string> {
  if (!raw) {
    return new Set();
  }
  return new Set(
    raw
      .split(",")
      .map((entry) => normalizeRingIdentifier(entry))
      .filter((entry) => entry.length > 0)
  );
}

function normalizeRingIdentifier(value: string): string {
  return value.trim().toLowerCase();
}

function isKnownUnknownComputeTarget(
  computeTargetId: string,
  now: number
): boolean {
  const expiresAt = unknownComputeTargets.get(computeTargetId);
  if (expiresAt === undefined) {
    return false;
  }
  if (now >= expiresAt) {
    unknownComputeTargets.delete(computeTargetId);
    return false;
  }
  return true;
}

function rememberUnknownComputeTarget(
  computeTargetId: string,
  now: number
): void {
  for (const [id, expiresAt] of unknownComputeTargets) {
    if (now >= expiresAt) {
      unknownComputeTargets.delete(id);
    }
  }
  unknownComputeTargets.set(computeTargetId, now + UnknownComputeTargetTtlMs);
  while (unknownComputeTargets.size > UnknownComputeTargetMaxEntries) {
    const oldest = unknownComputeTargets.keys().next().value;
    if (oldest === undefined) {
      return;
    }
    unknownComputeTargets.delete(oldest);
  }
}
