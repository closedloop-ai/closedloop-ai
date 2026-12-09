import type { AgentComponentInvocationAnchor } from "@repo/api/src/types/agent-component-invocation";
import type {
  AgentSessionDetail,
  SessionLinkedArtifact,
} from "@repo/api/src/types/agent-session";
import type { ReactNode } from "react";
import type { SessionDetailErrorKind } from "./agent-session-detail-states";

export type AgentSessionShellViewProps = {
  session?: AgentSessionDetail;
  isLoading: boolean;
  isError?: boolean;
  errorKind?: SessionDetailErrorKind;
  backHref: string;
  selectedThreadId?: string | null;
  transcriptFileKey?: string;
  buildTranscriptFileHref?: (fileKey: string) => string;
  invocationAnchor?: AgentComponentInvocationAnchor | null;
  buildArtifactHref?: (artifact: SessionLinkedArtifact) => string | null;
  artifactHrefPending?: boolean;
  getBranchHref?: (branchArtifactId: string) => string;
  getComponentHref?: (componentSlug: string) => string;
  transcriptNeverExpected?: boolean;
  titleActions?: ReactNode;
};
