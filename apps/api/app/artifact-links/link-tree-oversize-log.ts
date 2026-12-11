import "server-only";

import type {
  ArtifactLink,
  LinkDirection,
  LinkType,
} from "@repo/api/src/types/artifact";
import { log } from "@repo/observability/log";
import {
  EmissionRollupCause,
  FixedWindowEmissionThrottle,
} from "@/lib/observability/fixed-window-emission-throttle";

const OVERSIZE_LINK_TREE_EVENT = "artifact_link_tree_oversize";

const OVERSIZE_LINK_TREE_SUPPRESSED_EVENT =
  "artifact_link_tree_oversize_suppressed";

export const OVERSIZE_LINK_TREE_LINK_COUNT = 5000;

export const OVERSIZE_LINK_TREE_MAX_PER_WINDOW = 5;

export const oversizeLinkTreeThrottle = new FixedWindowEmissionThrottle<string>(
  {
    maxPerWindow: OVERSIZE_LINK_TREE_MAX_PER_WINDOW,
    onFlush: (organizationId, suppressedCount, cause) =>
      logOversizeSuppressed(organizationId, suppressedCount, cause),
  }
);

export function reportOversizeLinkTree(params: {
  organizationId: string;
  artifactId: string;
  direction: LinkDirection;
  maxDepth: number;
  linkType?: LinkType;
  links: readonly ArtifactLink[];
}): void {
  const now = Date.now();
  oversizeLinkTreeThrottle.drainExpired(now);

  if (params.links.length < OVERSIZE_LINK_TREE_LINK_COUNT) {
    return;
  }

  const decision = oversizeLinkTreeThrottle.record(
    params.organizationId,
    params.organizationId,
    now
  );
  if (decision.flushedSuppressedCount > 0) {
    logOversizeSuppressed(
      params.organizationId,
      decision.flushedSuppressedCount,
      EmissionRollupCause.Window
    );
  }
  if (!decision.emit) {
    return;
  }

  const endpointIds = new Set<string>();
  for (const link of params.links) {
    endpointIds.add(link.sourceId);
    endpointIds.add(link.targetId);
  }

  log.warn(OVERSIZE_LINK_TREE_EVENT, {
    organizationId: params.organizationId,
    artifactId: params.artifactId,
    direction: params.direction,
    maxDepth: params.maxDepth,
    linkType: params.linkType ?? null,
    links: params.links.length,
    distinctEndpoints: endpointIds.size,
    threshold: OVERSIZE_LINK_TREE_LINK_COUNT,
  });
}

function logOversizeSuppressed(
  organizationId: string,
  suppressed: number,
  flushedBy: EmissionRollupCause
): void {
  log.warn(OVERSIZE_LINK_TREE_SUPPRESSED_EVENT, {
    organizationId,
    suppressed,
    flushedBy,
    threshold: OVERSIZE_LINK_TREE_LINK_COUNT,
  });
}
