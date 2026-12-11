import type { User } from "@repo/api/src/types/user";
import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  USER_SELF_LABEL,
  USER_UNKNOWN_LABEL,
} from "../../../shared/components/comments/comment-control-labels";
import { getUserDisplayName } from "../../../shared/lib/user-utils";

const reads = vi.hoisted(() => ({
  members: undefined as
    | Pick<User, "id" | "firstName" | "lastName" | "email">[]
    | undefined,
  viewer: undefined as { id: string } | undefined,
}));

vi.mock("../use-users", () => ({
  useOrganizationUsers: () => ({ data: reads.members }),
  useCurrentUser: () => ({ data: reads.viewer }),
}));

import { useReactorName } from "../use-reactor-name";

const SAM = {
  id: "user-sam",
  firstName: "Sam",
  lastName: "Park",
  email: "sam@example.com",
};

beforeEach(() => {
  reads.members = [SAM, { ...SAM, id: "user-me", firstName: "Me" }];
  reads.viewer = { id: "user-me" };
});

describe("useReactorName (PLN-2187 T-6.8)", () => {
  it("names a member, the viewer as Liveblocks does, and anyone else as unknown", () => {
    const name = renderHook(() => useReactorName()).result.current;

    expect(name?.(SAM.id)).toBe(getUserDisplayName(SAM));
    expect(name?.("user-me")).toBe(USER_SELF_LABEL);
    expect(name?.("user-gone")).toBe(USER_UNKNOWN_LABEL);
  });

  it("names no one until both reads land", () => {
    reads.viewer = undefined;

    expect(renderHook(() => useReactorName()).result.current).toBeUndefined();
  });
});
