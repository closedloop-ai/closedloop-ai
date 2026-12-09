import {
  AGENT_SESSION_RETIRED_PATCH_KEYS,
  AgentSessionPatchField,
  ArtifactRowFieldMutationErrorCode,
} from "@repo/api/src/types/artifact-row-field-edit";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const SESSION_ID = "55555555-5555-4555-8555-555555555551";
const OWNER_ID = "22222222-2222-4222-8222-222222222222";

const mocks = vi.hoisted(() => ({
  user: {
    id: "22222222-2222-4222-8222-222222222221",
    organizationId: "11111111-1111-4111-8111-111111111111",
  },
  updateSession: vi.fn(),
  rename: vi.fn(),
  updatePriority: vi.fn(),
}));

vi.mock("@repo/database", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  withDb: (await import("@/__tests__/utils/mock-with-db")).mockWithDb(),
}));

vi.mock("@/lib/auth/with-any-auth", () => ({
  withAnyAuth:
    (handler: (...args: unknown[]) => Promise<Response>) =>
    (request: NextRequest, context: { params: Promise<unknown> }) =>
      handler(
        {
          authMethod: "session",
          user: mocks.user,
          clerkOrgId: "org_2fXk8733",
          clerkUserId: "user_2fXk8733",
        },
        request,
        context.params
      ),
}));

vi.mock("../service", () => ({
  agentSessionsService: { findSessionDetail: vi.fn() },
}));

vi.mock("../session-write-service", () => ({
  sessionWriteService: { updateSession: mocks.updateSession },
}));

vi.mock("../session-rename-service", () => ({
  sessionRenameService: { rename: mocks.rename },
}));

vi.mock("@/app/documents/artifact-bulk-priority-service", () => ({
  artifactBulkPriorityService: { updatePriority: mocks.updatePriority },
}));

import { PATCH } from "./route";

function request(body: unknown) {
  return new NextRequest("https://api.example.test/agent-sessions/x", {
    method: "PATCH",
    body: JSON.stringify(body),
  });
}

const context = { params: Promise.resolve({ id: SESSION_ID }) };

beforeEach(() => {
  vi.clearAllMocks();
});

describe("PATCH /agent-sessions/[id] refuses an owner change (ISS-13560)", () => {
  it.each(Object.keys(AGENT_SESSION_RETIRED_PATCH_KEYS))(
    "refuses %s as unsupported_field with a 400 and writes nothing",
    async (key) => {
      const response = await PATCH(request({ [key]: OWNER_ID }), context);
      const body = await response.json();

      expect(response.status).toBe(400);
      expect(body.code).toBe(
        ArtifactRowFieldMutationErrorCode.UnsupportedField
      );
      expect(body.details.unsupportedFields).toEqual([key]);
      expect(body.details.writableFields).toEqual(
        Object.values(AgentSessionPatchField)
      );
      expect(mocks.updateSession).not.toHaveBeenCalled();
      expect(mocks.rename).not.toHaveBeenCalled();
      expect(mocks.updatePriority).not.toHaveBeenCalled();
    }
  );

  it("refuses the whole request when an owner key rides beside a writable field", async () => {
    const response = await PATCH(
      request({ status: SESSION_STATUS.INACTIVE, ownerUserId: OWNER_ID }),
      context
    );

    expect(response.status).toBe(400);
    expect((await response.json()).code).toBe(
      ArtifactRowFieldMutationErrorCode.UnsupportedField
    );
    expect(mocks.updateSession).not.toHaveBeenCalled();
  });

  it("refuses a null owner too, since clearing an owner is also a change", async () => {
    const response = await PATCH(request({ ownerUserId: null }), context);

    expect(response.status).toBe(400);
    expect(mocks.updateSession).not.toHaveBeenCalled();
  });

  it("refuses the owner's read name, assignee, the same way", async () => {
    const response = await PATCH(request({ assignee: OWNER_ID }), context);
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body.details.unsupportedFields).toEqual(["assignee"]);
    expect(mocks.updateSession).not.toHaveBeenCalled();
  });
});
