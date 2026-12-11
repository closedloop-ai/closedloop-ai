import type {
  AgentSessionListItem,
  SessionLinkedArtifact,
} from "@repo/api/src/types/agent-session";
import { DocumentType } from "@repo/api/src/types/document";

export type SessionLinkedEntityChip = Readonly<{
  key: string;
  label: string;
  href: string | null;
  title: string | null;
}>;

export const SESSION_LINKED_ISSUES_OVERFLOW_TEST_ID =
  "session-linked-issues-overflow" as const;

export function sessionLinkedChipsTrackTestId(overflowTestId: string): string {
  return `${overflowTestId}-track`;
}

export function resolveSessionIssueChips(
  item: AgentSessionListItem,
  buildHref?: (artifact: SessionLinkedArtifact) => string | null
): readonly SessionLinkedEntityChip[] {
  const chips: SessionLinkedEntityChip[] = [];
  const seen = new Set<string>();
  for (const artifact of item.linkedArtifacts ?? []) {
    if (
      artifact.documentType !== DocumentType.Feature ||
      seen.has(artifact.id)
    ) {
      continue;
    }
    const label = artifact.slug ?? artifact.name;
    if (!label) {
      continue;
    }
    seen.add(artifact.id);
    chips.push({
      key: artifact.id,
      label,
      href: buildHref?.(artifact) ?? null,
      title: artifact.name && artifact.name !== label ? artifact.name : null,
    });
  }
  return chips;
}
