import { ApproverRole } from "@repo/api/src/types/user";
import type { FilterToken } from "@repo/observability/telemetry/filter-tokens";
import { NextRequest } from "next/server";

export const USER = {
  active: true,
  avatarUrl: null,
  clerkId: "clerk_user_1",
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
  email: "test@example.com",
  firstName: "Test",
  githubUsername: null,
  id: "019f0fcb-8336-7c4d-9f64-528fb9520c31",
  lastName: "User",
  linearId: null,
  organizationId: "019f0fcb-8336-7c4d-9f64-528fb9520c30",
  phoneNumber: null,
  role: ApproverRole.Engineer,
  slackId: null,
  updatedAt: new Date("2026-01-01T00:00:00.000Z"),
};

export const TEAM_ID = "019f0fcb-8336-7c4d-9f64-528fb9520c32";

export function identity(): {
  user: typeof USER;
  clerkOrgId: string;
  clerkUserId: string;
} {
  return {
    user: USER,
    clerkOrgId: "org_clerk_1",
    clerkUserId: "user_clerk_1",
  };
}

export function request(path: string): NextRequest {
  return new NextRequest(`http://localhost:3002${path}`);
}

export function metricPayloads(
  logInfoCalls: unknown[][],
  token: FilterToken
): Record<string, unknown>[] {
  return logInfoCalls
    .map(([message]) => message)
    .filter((message): message is string => typeof message === "string")
    .map((message) => JSON.parse(message) as Record<string, unknown>)
    .filter((payload) => payload.metric === token);
}
