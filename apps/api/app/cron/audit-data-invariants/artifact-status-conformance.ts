import { ArtifactType } from "@repo/api/src/types/artifact";
import { statusOptionsForSubtype } from "@repo/api/src/types/document";
import { GitHubPRState } from "@repo/api/src/types/github-status";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { StorybookStoryStatus } from "@repo/api/src/types/storybook-story-link";
import { withDb } from "@repo/database";
import { DEPLOYMENT_STATE_OPTIONS } from "@/app/deployments/deployment-state";

const MAX_OFF_VOCABULARY_LABELS = 10;

const BRANCH_STATUS_OPTIONS: readonly string[] = Object.values(GitHubPRState);

const SESSION_STATUS_OPTIONS: readonly string[] = Object.values(SESSION_STATUS);

const STATUS_VOCABULARY_BY_TYPE: Record<
  ArtifactType,
  (subtype: string | null) => readonly string[]
> = {
  [ArtifactType.Document]: (subtype) => statusOptionsForSubtype(subtype),
  [ArtifactType.Branch]: () => BRANCH_STATUS_OPTIONS,
  [ArtifactType.Deployment]: () => DEPLOYMENT_STATE_OPTIONS,
  [ArtifactType.Session]: () => SESSION_STATUS_OPTIONS,
  [ArtifactType.StorybookStory]: () => STORYBOOK_STORY_STATUS_OPTIONS,
};

const STORYBOOK_STORY_STATUS_OPTIONS: readonly string[] =
  Object.values(StorybookStoryStatus);

export type ArtifactStatusGroup = {
  type: string;
  subtype: string | null;
  status: string;
  artifactCount: number;
};

export type OffVocabularyArtifactStatuses = {
  count: number;
  byStatus: ArtifactStatusGroup[];
};

export function isOffVocabularyArtifactStatus(group: {
  type: string;
  subtype: string | null;
  status: string;
}): boolean {
  if (!Object.hasOwn(STATUS_VOCABULARY_BY_TYPE, group.type)) {
    return true;
  }
  const vocabulary = STATUS_VOCABULARY_BY_TYPE[group.type as ArtifactType](
    group.subtype
  );
  return !vocabulary.includes(group.status);
}

export function checkOffVocabularyArtifactStatuses(): Promise<OffVocabularyArtifactStatuses> {
  return withDb(async (db) => {
    const rows = await db.$queryRaw<
      Array<{
        type: string;
        subtype: string | null;
        status: string;
        artifact_count: bigint;
      }>
    >`
      SELECT a.type::text AS type,
             a.subtype::text AS subtype,
             a.status AS status,
             COUNT(*) AS artifact_count
      FROM artifacts a
      GROUP BY a.type, a.subtype, a.status
    `;

    let count = 0;
    const offVocabulary: ArtifactStatusGroup[] = [];
    for (const row of rows) {
      if (!isOffVocabularyArtifactStatus(row)) {
        continue;
      }
      const artifactCount = Number(row.artifact_count);
      count += artifactCount;
      offVocabulary.push({
        type: row.type,
        subtype: row.subtype,
        status: row.status,
        artifactCount,
      });
    }

    offVocabulary.sort(compareByRarestFirst);
    return {
      count,
      byStatus: offVocabulary.slice(0, MAX_OFF_VOCABULARY_LABELS),
    };
  });
}

function compareByRarestFirst(
  left: ArtifactStatusGroup,
  right: ArtifactStatusGroup
): number {
  if (left.artifactCount !== right.artifactCount) {
    return left.artifactCount - right.artifactCount;
  }
  if (left.type !== right.type) {
    return left.type < right.type ? -1 : 1;
  }
  if (left.status !== right.status) {
    return left.status < right.status ? -1 : 1;
  }
  return (left.subtype ?? "") < (right.subtype ?? "") ? -1 : 1;
}
