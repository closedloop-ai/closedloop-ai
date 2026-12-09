import type { SessionLinkedArtifact } from "@repo/api/src/types/agent-session";
import { DocumentType } from "@repo/api/src/types/document";
import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DesktopAuthStatus } from "../../../../shared/contracts";
import type { DesktopAuthState } from "../../../types/desktop-api";
import { useDesktopLinkedEntityColumns } from "../use-desktop-linked-entity-columns";

const stubs = vi.hoisted(() => ({
  organizationSlug: null as string | null,
  origin: null as string | null,
}));

vi.mock("../../../shared-agent-sessions/use-desktop-identity", () => ({
  useDesktopIdentity: () => ({
    identity: stubs.organizationSlug
      ? { organizationSlug: stubs.organizationSlug }
      : null,
    isResolved: true,
  }),
}));

vi.mock("../../../shared-agent-sessions/use-web-app-origin", () => ({
  useWebAppOrigin: () => ({ origin: stubs.origin, isResolved: true }),
}));

const AUTH_STATE = {
  status: DesktopAuthStatus.Authenticated,
  userId: "user-1",
} as DesktopAuthState;

const ISSUE: SessionLinkedArtifact = {
  id: "artifact-1",
  slug: "FEA-4210",
  name: null,
  documentType: DocumentType.Feature,
  role: "referenced",
};

beforeEach(() => {
  stubs.organizationSlug = "acme";
  stubs.origin = "https://app.closedloop.ai";
});

describe("useDesktopLinkedEntityColumns", () => {
  it("opts in on cloud mode and out on local mode", () => {
    expect(
      renderHook(() => useDesktopLinkedEntityColumns(true, AUTH_STATE)).result
        .current.showLinkedEntityColumns
    ).toBe(true);
    expect(
      renderHook(() => useDesktopLinkedEntityColumns(false, AUTH_STATE)).result
        .current.showLinkedEntityColumns
    ).toBe(false);
  });

  it("builds the ABSOLUTE web-app URL for an issue chip", () => {
    const { result } = renderHook(() =>
      useDesktopLinkedEntityColumns(true, AUTH_STATE)
    );

    expect(result.current.getIssueHref(ISSUE)).toBe(
      "https://app.closedloop.ai/acme/documents/FEA-4210"
    );
  });

  it("leaves the chip inert rather than pairing an origin with a foreign slug", () => {
    stubs.origin = null;
    expect(
      renderHook(() =>
        useDesktopLinkedEntityColumns(true, AUTH_STATE)
      ).result.current.getIssueHref(ISSUE)
    ).toBeNull();

    stubs.origin = "https://app.closedloop.ai";
    stubs.organizationSlug = null;
    expect(
      renderHook(() =>
        useDesktopLinkedEntityColumns(true, AUTH_STATE)
      ).result.current.getIssueHref(ISSUE)
    ).toBeNull();
  });

  it("returns null for an artifact with no navigable route", () => {
    const { result } = renderHook(() =>
      useDesktopLinkedEntityColumns(true, AUTH_STATE)
    );

    expect(result.current.getIssueHref({ ...ISSUE, slug: null })).toBeNull();
    expect(result.current.getIssueHref(ISSUE)).not.toBeNull();
  });
});
