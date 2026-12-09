import { useSyncConsentRecord } from "../components/onboarding/use-sync-consent-record";
import { useDesktopAuth } from "../shared-agent-sessions/desktop-auth-provider";
import { resolveTranscriptNeverExpected } from "../shared-agent-sessions/transcript-never-expected";
import { useTranscriptSyncStatus } from "./use-transcript-sync-status";

export function useTranscriptNeverExpected(
  sessionComputeTargetId: string | null
): boolean | undefined {
  const { state } = useDesktopAuth();
  const consent = useSyncConsentRecord(state.userId);
  const statusRead = useTranscriptSyncStatus();

  return resolveTranscriptNeverExpected({
    consentResolved: consent.isResolved,
    consentRecord: consent.record,
    organizationId: state.organizationId,
    deviceComputeTargetId:
      statusRead.state === "ready" ? statusRead.snapshot.computeTargetId : null,
    sessionComputeTargetId,
  });
}
