import type { ApiResult } from "@repo/api/src/types/common";
import { ProjectErrorCode } from "@repo/api/src/types/project";
import type { ProjectTeamOption } from "@repo/api/src/types/teams";
import { log } from "@repo/observability/log";
import type { NextResponse } from "next/server";
import type { z } from "zod";
import { teamsService } from "@/app/teams/service";
import {
  badRequestResponse,
  formatZodErrors,
  scheduleLogFlush,
} from "@/lib/route-utils";
import { isRecord } from "@/lib/type-guards";
import { TEAM_REQUIRED_MESSAGE } from "./validators";

export const TeamRequirementVerb = {
  Create: "create",
  Update: "update",
} as const;
export type TeamRequirementVerb =
  (typeof TeamRequirementVerb)[keyof typeof TeamRequirementVerb];

const TEAM_ROSTER_MESSAGE_BUDGET = 4000;

const MAX_ISSUES_RENDERED = 10;

const TEAM_IDS_FIELD = "teamIds";

export async function teamRequirementErrorResponse(params: {
  issues: z.core.$ZodIssue[] | undefined;
  rawBody: unknown;
  organizationId: string;
  verb: TeamRequirementVerb;
}): Promise<NextResponse<ApiResult<never>> | null> {
  const { issues, rawBody, organizationId, verb } = params;
  if (!issues?.length) {
    return null;
  }

  const { teamIssues, otherIssues, overCapIssue } = partitionIssues(
    issues,
    rawBody
  );

  if (overCapIssue) {
    return badRequestResponse(
      joinParts([
        renderIssues([overCapIssue]),
        trailingIssues([...teamIssues, ...otherIssues]),
      ])
    );
  }

  if (teamIssues.length === 0) {
    return null;
  }

  const teams = await listTeamOptionsOrNull(organizationId);
  if (!teams) {
    return null;
  }

  return teamRequirementResponse(
    joinParts([
      teamIssueMessage(teamIssues),
      remediationSentence(teams, verb),
      trailingIssues(otherIssues),
    ]),
    teams
  );
}

export async function unresolvedTeamErrorResponse(params: {
  message: string;
  organizationId: string;
  verb: TeamRequirementVerb;
}): Promise<NextResponse<ApiResult<never>>> {
  const { message, organizationId, verb } = params;
  const teams = await listTeamOptionsOrNull(organizationId);
  if (!teams) {
    return badRequestResponse(message);
  }
  return teamRequirementResponse(
    `${message} ${remediationSentence(teams, verb)}`,
    teams
  );
}

async function listTeamOptionsOrNull(
  organizationId: string
): Promise<ProjectTeamOption[] | null> {
  try {
    return await teamsService.listTeamOptions(organizationId);
  } catch (error) {
    log.error("Failed to load team roster for project team remediation", {
      error,
      organizationId,
    });
    scheduleLogFlush();
    return null;
  }
}

function partitionIssues(
  issues: z.core.$ZodIssue[],
  rawBody: unknown
): {
  teamIssues: z.core.$ZodIssue[];
  otherIssues: z.core.$ZodIssue[];
  overCapIssue: z.core.$ZodIssue | null;
} {
  const teamIssues: z.core.$ZodIssue[] = [];
  const otherIssues: z.core.$ZodIssue[] = [];
  let overCapIssue: z.core.$ZodIssue | null = null;

  for (const issue of issues) {
    if (isOverCapIssue(issue)) {
      overCapIssue ??= issue;
    } else if (isTeamRequirementIssue(issue, rawBody)) {
      teamIssues.push(issue);
    } else {
      otherIssues.push(issue);
    }
  }

  return { teamIssues, otherIssues, overCapIssue };
}

function isOverCapIssue(issue: z.core.$ZodIssue): boolean {
  return (
    issue.path[0] === TEAM_IDS_FIELD &&
    issue.path.length === 1 &&
    issue.code === "too_big"
  );
}

function isTeamRequirementIssue(
  issue: z.core.$ZodIssue,
  rawBody: unknown
): boolean {
  if (issue.path[0] !== TEAM_IDS_FIELD) {
    return false;
  }

  if (issue.path.length === 1) {
    if (issue.code === "too_small") {
      return true;
    }
    return (
      issue.code === "invalid_type" &&
      !(isRecord(rawBody) && Object.hasOwn(rawBody, TEAM_IDS_FIELD))
    );
  }

  return issue.code === "invalid_format";
}

function teamIssueMessage(issues: z.core.$ZodIssue[]): string {
  const shown = issues.slice(0, MAX_ISSUES_RENDERED);
  const rendered = shown
    .map((issue) =>
      issue.code === "invalid_type"
        ? `${TEAM_IDS_FIELD}: ${TEAM_REQUIRED_MESSAGE}`
        : formatZodErrors([issue])
    )
    .join(", ");
  return withOmittedCount(rendered, issues.length - shown.length);
}

function renderIssues(issues: z.core.$ZodIssue[]): string {
  const shown = issues.slice(0, MAX_ISSUES_RENDERED);
  return withOmittedCount(formatZodErrors(shown), issues.length - shown.length);
}

function trailingIssues(issues: z.core.$ZodIssue[]): string {
  return issues.length > 0 ? `Also invalid — ${renderIssues(issues)}.` : "";
}

function withOmittedCount(rendered: string, omitted: number): string {
  return omitted > 0 ? `${rendered} (and ${omitted} more)` : rendered;
}

function joinParts(parts: string[]): string {
  return parts.filter((part) => part.length > 0).join(" ");
}

function remediationSentence(
  teams: ProjectTeamOption[],
  verb: TeamRequirementVerb
): string {
  if (teams.length === 0) {
    const action =
      verb === TeamRequirementVerb.Create
        ? "before a project can be created"
        : "before a project's teams can be changed";
    return `This organization has no teams; one must be created in the web app ${action}. API keys cannot create teams.`;
  }

  const { named, omitted } = namedWithinBudget(teams);
  const truncation =
    omitted > 0
      ? ` (${named.length} of ${teams.length} shown; ${omitted} omitted for length — call the list-teams MCP tool, or GET /teams, for the complete set; details.teams also carries it)`
      : "";
  return `Teams in this organization${truncation}: ${named.join(", ")}.`;
}

function namedWithinBudget(teams: ProjectTeamOption[]): {
  named: string[];
  omitted: number;
} {
  const named: string[] = [];
  let used = 0;

  for (const team of teams) {
    const entry = `${team.name} (${team.id})`;
    const cost = entry.length + (named.length > 0 ? 2 : 0);
    if (named.length > 0 && used + cost > TEAM_ROSTER_MESSAGE_BUDGET) {
      break;
    }
    named.push(entry);
    used += cost;
  }

  return { named, omitted: teams.length - named.length };
}

function teamRequirementResponse(
  message: string,
  teams: ProjectTeamOption[]
): NextResponse<ApiResult<never>> {
  return badRequestResponse(message, {
    code: ProjectErrorCode.ProjectTeamRequired,
    details: { teams },
  });
}
