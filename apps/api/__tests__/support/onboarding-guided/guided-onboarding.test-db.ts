import type { JsonObject } from "@repo/api/src/types/common";
import type { GitHubInstallationStatus } from "@repo/database";
import { vi } from "vitest";
import {
  createFakeDelegate,
  type FakeDelegate,
  matchesPrismaWhere,
} from "@/__tests__/support/prisma-write-semantics.test-fixtures";

type Row = Record<string, unknown>;

export type FakeAttemptRow = {
  id: string;
  userId: string;
  organizationId: string;
  experienceVariant: string;
  host: string;
  state: unknown;
  revision: number;
  lastCommandId: string | null;
  accountSkippedAt: Date | null;
  desktopDownloadedAt: Date | null;
  tourCompletedAt: Date | null;
  invitesSentAt: Date | null;
  completedAt: Date | null;
  createdAt: Date;
};

export type FakeUserRow = {
  id: string;
  organizationId: string;
  active: boolean;
};

export type FakeInstallationRow = {
  id: string;
  organizationId: string;
  status: GitHubInstallationStatus;
};

export type FakeComputeTargetRow = {
  id: string;
  organizationId: string;
  userId: string;
  isCloudSentinel: boolean;
  lastAgentSessionSyncSucceededAt: Date | null;
};

export type FakeOrganizationRow = {
  id: string;
  createdAt: Date;
  settings: JsonObject;
};

export type FakeOrganizationScopedRow = {
  id: string;
  organizationId: string;
};

export type FakeGitHubUserConnectionRow = {
  organizationId: string;
  userId: string;
  revokedAt: Date | null;
  scopes: string[];
};

export type GuidedOnboardingSeed = {
  attempts?: FakeAttemptRow[];
  users?: FakeUserRow[];
  installations?: FakeInstallationRow[];
  githubUserConnections?: FakeGitHubUserConnectionRow[];
  computeTargets?: FakeComputeTargetRow[];
  organizations?: FakeOrganizationRow[];
  teams?: FakeOrganizationScopedRow[];
  projects?: FakeOrganizationScopedRow[];
};

type CountingDelegate = FakeDelegate & { count: ReturnType<typeof vi.fn> };

export type GuidedOnboardingDb = {
  client: Record<string, unknown>;
  attempts: FakeAttemptRow[];
  delegates: {
    onboardingAttempt: FakeDelegate;
    user: CountingDelegate;
    gitHubInstallation: FakeDelegate;
    gitHubUserConnection: FakeDelegate;
    computeTarget: FakeDelegate;
    googleIntegration: FakeDelegate;
    organization: FakeDelegate;
    team: CountingDelegate;
    project: CountingDelegate;
  };
};

let createdAttemptSequence = 0;

const ATTEMPT_UNIQUE_KEYS = [["id"], ["userId", "organizationId"]];

export function createGuidedOnboardingDb(
  seed: GuidedOnboardingSeed = {}
): GuidedOnboardingDb {
  const attempts = seed.attempts ?? [];
  const onboardingAttempt = createFakeDelegate(
    attempts,
    ATTEMPT_UNIQUE_KEYS,
    () => {
      createdAttemptSequence += 1;
      return {
        id: `attempt-created-${createdAttemptSequence}`,
        createdAt: new Date(),
      };
    }
  );
  const delegates = {
    onboardingAttempt,
    user: countingDelegate(seed.users ?? []),
    gitHubInstallation: createFakeDelegate(seed.installations ?? []),
    gitHubUserConnection: createFakeDelegate(seed.githubUserConnections ?? []),
    computeTarget: createFakeDelegate(seed.computeTargets ?? []),
    googleIntegration: createFakeDelegate([]),
    organization: createFakeDelegate(seed.organizations ?? []),
    team: countingDelegate(seed.teams ?? []),
    project: countingDelegate(seed.projects ?? []),
  };

  return { attempts, delegates, client: delegates };
}

function countingDelegate(rows: Row[]): CountingDelegate {
  return Object.assign(createFakeDelegate(rows), {
    count: vi.fn((args: Row = {}) =>
      Promise.resolve(
        rows.filter((row) => matchesPrismaWhere(row, (args.where as Row) ?? {}))
          .length
      )
    ),
  });
}
