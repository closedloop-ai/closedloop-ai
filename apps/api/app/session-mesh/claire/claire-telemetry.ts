import { createThrottledMonitoredEvent } from "@/lib/observability/throttled-monitored-event";

const corruptArtifact = createThrottledMonitoredEvent();
const rejectedInput = createThrottledMonitoredEvent("warn");

export const CLAIRE_ARTIFACT_CORRUPT_EVENT = "claire_artifact_corrupt";
export const CLAIRE_PUBLISH_REJECTED_EVENT = "claire_publish_rejected";

export function reportCorruptClaireArtifact(input: {
  organizationId: string;
  artifactId: string;
  analysisType: string;
}) {
  corruptArtifact.report(
    input.organizationId,
    {
      event: CLAIRE_ARTIFACT_CORRUPT_EVENT,
      payload: { organizationId: input.organizationId },
    },
    { artifactId: input.artifactId, analysisType: input.analysisType }
  );
}

export function reportRejectedClairePublish(input: {
  organizationId: string;
  code: string;
  analysisType: string;
}) {
  rejectedInput.report(
    input.organizationId,
    {
      event: CLAIRE_PUBLISH_REJECTED_EVENT,
      payload: { organizationId: input.organizationId, code: input.code },
    },
    { analysisType: input.analysisType }
  );
}
