import { useAgentSessionDetail } from "@repo/app/agents/hooks/use-agent-sessions";
import { useFeatureFlagEnabledOptional } from "@repo/app/shared/feature-flags/use-feature-flag-enabled";
import { DESKTOP_SESSION_DETAIL_READ_SOURCE_FEATURE_FLAG_KEY } from "../../../shared/feature-flags";
import { AppCoreReadSourceBadge } from "../app-core-read-source-badge";

export function SessionReadSourceTopbarAction({
  sessionId,
}: Readonly<{
  sessionId: string | null;
}>) {
  if (!sessionId) {
    return null;
  }
  return <SessionReadSourceBadge sessionId={sessionId} />;
}

function SessionReadSourceBadge({
  sessionId,
}: Readonly<{ sessionId: string }>) {
  const enabled = useFeatureFlagEnabledOptional(
    DESKTOP_SESSION_DETAIL_READ_SOURCE_FEATURE_FLAG_KEY
  );
  const { data } = useAgentSessionDetail(sessionId, { enabled: false });
  if (!(enabled && data)) {
    return null;
  }
  return <AppCoreReadSourceBadge surfaceLabel="session" />;
}
