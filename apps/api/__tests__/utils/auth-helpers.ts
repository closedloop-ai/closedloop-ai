import type { User } from "@repo/api/src/types/user";
import { NextRequest } from "next/server";
import type { AuthContext } from "@/lib/auth/with-auth";

export function createTestAuthContext(
  overrides?: Partial<AuthContext>
): AuthContext {
  const defaultUser: User = {
    id: "test-user-id",
    organizationId: "test-org-id",
    clerkId: "clerk_test_user",
    email: "test@example.com",
    firstName: "Test",
    lastName: "User",
    role: "ENGINEER",
    active: true,
    createdAt: new Date(),
    updatedAt: new Date(),
    avatarUrl: null,
    phoneNumber: null,
    linearId: null,
    slackId: null,
    githubUsername: null,
  };

  return {
    user: overrides?.user ?? defaultUser,
    clerkUserId: overrides?.clerkUserId ?? "clerk_test_user",
    clerkOrgId: overrides?.clerkOrgId ?? "org_test",
    authMethod: overrides?.authMethod ?? "session",
    apiKeyScopes: overrides?.apiKeyScopes,
    orgRole: overrides?.orgRole,
    ...(overrides?.apiKeyId ? { apiKeyId: overrides.apiKeyId } : {}),
  };
}

export function createMockRequest(options?: {
  url?: string;
  method?: string;
  body?: unknown;
  headers?: Record<string, string>;
}): NextRequest {
  const url = options?.url ?? "http://localhost:3002/api/test";
  const method = options?.method ?? "GET";
  const headers = new Headers(options?.headers ?? {});

  if (options?.body) {
    headers.set("Content-Type", "application/json");
  }

  return new NextRequest(url, {
    method,
    headers,
    body: options?.body ? JSON.stringify(options.body) : undefined,
  });
}

export function createMockRouteContext<T extends Record<string, string>>(
  params: T
): { params: Promise<T> } {
  return { params: Promise.resolve(params) };
}

export function createCrossOrgAuthContext(
  userOrgId: string,
  targetOrgId: string
): AuthContext {
  return createTestAuthContext({
    user: {
      ...createTestAuthContext().user,
      organizationId: userOrgId,
    },
    clerkOrgId: targetOrgId,
  });
}

export function createAuthContextWithRole(
  role: "ENGINEER" | "PM" | "DESIGNER" | "TECH_LEAD" | "STAKEHOLDER"
): AuthContext {
  return createTestAuthContext({
    user: {
      ...createTestAuthContext().user,
      role,
    },
  });
}

export const ClerkOrgRoleFixture = {
  Admin: "org:admin",
  Owner: "org:owner",
  Member: "org:member",
} as const;

export type ClerkOrgRoleFixture =
  (typeof ClerkOrgRoleFixture)[keyof typeof ClerkOrgRoleFixture];

export const PRIVILEGED_CLERK_ORG_ROLES = [
  ClerkOrgRoleFixture.Admin,
  ClerkOrgRoleFixture.Owner,
] as const;
