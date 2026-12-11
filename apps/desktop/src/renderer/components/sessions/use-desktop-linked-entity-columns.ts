import type { SessionLinkedArtifact } from "@repo/api/src/types/agent-session";
import { useCallback } from "react";
import { buildArtifactWebHref } from "../../shared-agent-sessions/artifact-web-href";
import { useDesktopIdentity } from "../../shared-agent-sessions/use-desktop-identity";
import { useWebAppOrigin } from "../../shared-agent-sessions/use-web-app-origin";
import type { DesktopAuthState } from "../../types/desktop-api";

export type DesktopLinkedEntityColumns = Readonly<{
  showLinkedEntityColumns: boolean;
  getIssueHref: (artifact: SessionLinkedArtifact) => string | null;
}>;

export function useDesktopLinkedEntityColumns(
  hasLinkedEntityOperands: boolean,
  authState: DesktopAuthState
): DesktopLinkedEntityColumns {
  const { identity } = useDesktopIdentity(authState.status, authState.userId);
  const organizationSlug = identity?.organizationSlug ?? null;
  const { origin: webAppOrigin } = useWebAppOrigin();
  const getIssueHref = useCallback(
    (artifact: SessionLinkedArtifact) =>
      organizationSlug && webAppOrigin
        ? buildArtifactWebHref(webAppOrigin, organizationSlug, artifact)
        : null,
    [organizationSlug, webAppOrigin]
  );
  return { showLinkedEntityColumns: hasLinkedEntityOperands, getIssueHref };
}
