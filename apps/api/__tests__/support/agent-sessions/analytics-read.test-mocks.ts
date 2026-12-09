import type { Mock } from "vitest";
import { vi } from "vitest";
import type {
  AnalyticsProjectAssignmentRecord,
  AnalyticsSessionRecord,
} from "@/app/agent-sessions/service/records";
import {
  type buildRepositoryGroupRow,
  SessionReadStatement,
  sessionReadStatementOf,
} from "./service.test-harness";
import {
  answerSessionSummaryStatement,
  SessionSummaryStatement,
  sessionSummaryStatementOf,
} from "./session-summary-sql.test-mocks";

export function analyticsReadMocks(
  input: {
    sessions?: readonly AnalyticsSessionRecord[];
    repositoryGroups?: readonly ReturnType<typeof buildRepositoryGroupRow>[];
    projectAssignments?: readonly AnalyticsProjectAssignmentRecord[];
  } = {}
): {
  answer: (sql: unknown) => unknown[] | null;
  queryRaw: Mock<(sql: unknown) => Promise<unknown>>;
  sessionDetailFindMany: Mock;
} {
  const sessions = input.sessions ?? [];
  const answer = (sql: unknown): unknown[] | null => {
    const statement = sessionReadStatementOf(sql);
    if (statement === SessionReadStatement.AnalyticsPopulationIds) {
      return sessions.map((session) => ({ id: session.artifactId }));
    }
    if (statement === SessionReadStatement.AnalyticsProjectAssignments) {
      return [...(input.projectAssignments ?? [])];
    }
    if (sessionSummaryStatementOf(sql) === SessionSummaryStatement.Repository) {
      return answerSessionSummaryStatement(
        { repository: input.repositoryGroups ?? [] },
        sql
      ) as unknown[];
    }
    return null;
  };
  return {
    answer,
    queryRaw: vi.fn((sql: unknown) => Promise.resolve(answer(sql) ?? [])),
    sessionDetailFindMany: vi.fn(
      (args?: { where?: { artifactId?: { in?: readonly string[] } } }) => {
        const ids = new Set(args?.where?.artifactId?.in ?? []);
        return Promise.resolve(
          sessions.filter((session) => ids.has(session.artifactId))
        );
      }
    ),
  };
}
