import { ApproverRole, type User } from "@repo/api/src/types/user";

export function success<T>(data: T) {
  return { data, success: true };
}

export function currentUser(overrides: Partial<User> = {}): User {
  const now = new Date();
  return {
    active: true,
    avatarUrl: null,
    clerkId: "clerk-e2e-user",
    createdAt: now,
    email: "e2e@example.com",
    firstName: "E2E",
    githubUsername: null,
    id: "user-e2e",
    lastName: "User",
    linearId: null,
    organizationId: "org-e2e",
    phoneNumber: null,
    role: ApproverRole.Engineer,
    slackId: null,
    updatedAt: now,
    ...overrides,
  };
}
