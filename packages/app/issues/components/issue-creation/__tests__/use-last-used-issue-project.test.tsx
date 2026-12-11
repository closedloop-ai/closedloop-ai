import { AuthAdapterProvider } from "@repo/app/shared/auth/provider";
import { createStaticAuthAdapter } from "@repo/app/shared/auth/static-auth-adapter";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useLastUsedIssueProject } from "../use-last-used-issue-project";

function signedInAs(identity: { orgId: string | null; userId: string | null }) {
  const adapter = createStaticAuthAdapter(identity);
  return ({ children }: { children: ReactNode }) => (
    <AuthAdapterProvider adapter={adapter}>{children}</AuthAdapterProvider>
  );
}

const ORG_A = { orgId: "org-a", userId: "user-1" };
const ORG_B = { orgId: "org-b", userId: "user-1" };
const ORG_A_SECOND_USER = { orgId: "org-a", userId: "user-2" };

beforeEach(() => {
  localStorage.clear();
});
afterEach(() => {
  localStorage.clear();
});

describe("useLastUsedIssueProject (ISS-14372)", () => {
  it("AC-21 keeps the remembered project across a remount, under a key naming the user and the organization", () => {
    const first = renderHook(() => useLastUsedIssueProject(), {
      wrapper: signedInAs(ORG_A),
    });
    expect(first.result.current.projectId).toBeNull();

    act(() => first.result.current.remember("project-1"));
    expect(first.result.current.projectId).toBe("project-1");
    first.unmount();

    const second = renderHook(() => useLastUsedIssueProject(), {
      wrapper: signedInAs(ORG_A),
    });
    expect(second.result.current.projectId).toBe("project-1");
    expect(
      localStorage.getItem("issues:last-used-project::id:user-1:org-a")
    ).toBe('"project-1"');
  });

  it("AC-21 leaves another organization's remembered project alone", () => {
    const orgA = renderHook(() => useLastUsedIssueProject(), {
      wrapper: signedInAs(ORG_A),
    });
    act(() => orgA.result.current.remember("project-1"));

    const orgB = renderHook(() => useLastUsedIssueProject(), {
      wrapper: signedInAs(ORG_B),
    });
    expect(orgB.result.current.projectId).toBeNull();

    act(() => orgB.result.current.remember("project-2"));
    expect(orgA.result.current.projectId).toBe("project-1");
    expect(orgB.result.current.projectId).toBe("project-2");
  });

  it("AC-21 leaves a second account in the same organization and browser alone", () => {
    const first = renderHook(() => useLastUsedIssueProject(), {
      wrapper: signedInAs(ORG_A),
    });
    act(() => first.result.current.remember("project-1"));

    const second = renderHook(() => useLastUsedIssueProject(), {
      wrapper: signedInAs(ORG_A_SECOND_USER),
    });
    expect(second.result.current.projectId).toBeNull();

    act(() => second.result.current.remember("project-2"));
    expect(first.result.current.projectId).toBe("project-1");
    expect(
      localStorage.getItem("issues:last-used-project::id:user-2:org-a")
    ).toBe('"project-2"');
  });

  it.each([
    ["a number", "7"],
    ["an object", '{"id":"project-1"}'],
    ["an empty string", '""'],
    ["bytes that are not JSON", "project-1"],
  ])("AC-23 reads %s in storage as nothing remembered", (_label, stored) => {
    localStorage.setItem("issues:last-used-project::id:user-1:org-a", stored);

    const { result } = renderHook(() => useLastUsedIssueProject(), {
      wrapper: signedInAs(ORG_A),
    });

    expect(result.current.projectId).toBeNull();
  });

  it("AC-21 stores nothing without a signed-in organization", () => {
    const { result } = renderHook(() => useLastUsedIssueProject(), {
      wrapper: signedInAs({ orgId: null, userId: "user-1" }),
    });

    act(() => result.current.remember("project-1"));

    expect(localStorage.length).toBe(0);
  });
});
