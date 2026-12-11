import type { NextRequest } from "next/server";
import {
  createMockRequest,
  createMockRouteContext,
} from "@/__tests__/utils/auth-helpers";

export const ADMIN_GATE_CLERK_ORG_ID = "org_clerk_admin_gate";
export const ADMIN_GATE_CLERK_USER_ID = "clerk_user_admin_gate";

export const ADMIN_GATE_ORG_ROW_ID = "test-org-id";

export const ADMIN_GATE_ORG_ROW = {
  active: true,
  clerkId: ADMIN_GATE_CLERK_ORG_ID,
  createdAt: new Date("2026-01-01T00:00:00Z"),
  id: ADMIN_GATE_ORG_ROW_ID,
  name: "Acme",
  searchIncludeTranscripts: false,
  settings: {},
  slug: "acme",
  updatedAt: new Date("2026-01-01T00:00:00Z"),
};

export const ADMIN_GATE_NO_PARAMS = createMockRouteContext({});

export const ADMIN_GATE_REQUESTS = {
  frustration: {
    url: "https://api.example.test/settings/frustration",
    method: "PUT",
    body: { calculateSessionFrustration: true },
  },
} as const;

export type AdminGateHandlers = {
  putOrganization: RouteHandler;
  putFrustration: RouteHandler;
};

type RouteHandler = (
  request: NextRequest,
  context: { params: Promise<Record<string, string>> }
) => Promise<Response>;

export type AdminGateInvocation = {
  name: string;
  invoke: () => Promise<Response>;
};

export function buildAdminGateInvocations(
  handlers: AdminGateHandlers
): AdminGateInvocation[] {
  return [
    {
      name: "PUT /settings/frustration",
      invoke: () =>
        handlers.putFrustration(
          createMockRequest(ADMIN_GATE_REQUESTS.frustration),
          ADMIN_GATE_NO_PARAMS
        ),
    },
    {
      name: "PUT /organizations/[id] (admin-only field)",
      invoke: () =>
        handlers.putOrganization(
          createMockRequest({
            url: `https://api.example.test/organizations/${ADMIN_GATE_ORG_ROW_ID}`,
            method: "PUT",
            body: { searchIncludeTranscripts: true },
          }),
          createMockRouteContext({ id: ADMIN_GATE_ORG_ROW_ID })
        ),
    },
    {
      name: "PUT /organizations/[id] (slug change)",
      invoke: () =>
        handlers.putOrganization(
          createMockRequest({
            url: `https://api.example.test/organizations/${ADMIN_GATE_ORG_ROW_ID}`,
            method: "PUT",
            body: { slug: "renamed-org" },
          }),
          createMockRouteContext({ id: ADMIN_GATE_ORG_ROW_ID })
        ),
    },
  ];
}
