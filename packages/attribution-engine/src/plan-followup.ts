import { type Artifact, ArtifactKind, terms } from "./evidence-terms.ts";
import { unique } from "./segment-events.ts";

export function commissionedPlanFollowup(
  prompt: string,
  artifacts?: readonly Artifact[]
): string | undefined {
  if (approvalCheck.test(prompt) && followupIssue.test(prompt)) {
    return unique(
      (artifacts ?? terms(prompt).artifacts)
        .filter(({ kind }) => kind === ArtifactKind.Document)
        .map(({ id }) => id)
    );
  }
}

const approvalCheck =
  /\b(?:confirm|verify|check)\b[^.!?\r\n]{0,120}\bAPPROVED\b/i;
const followupIssue =
  /\b(?:file|create|open) (?:a|the) follow[- ]up (?:ticket|issue)\b[^.!?\r\n]{0,100}\bplan\b/i;
