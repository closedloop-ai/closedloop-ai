import { NotificationType } from "@repo/api/src/types/notification";
import { Result, Status } from "@repo/api/src/types/result";
import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";
import { GET as getRow, DELETE as removeRow } from "./[id]/route";
import { GET as artifacts } from "./my-artifacts/route";
import { PUT as preference } from "./preferences/route";
import { notificationReadService } from "./read-service";
import { GET as list } from "./route";
import { notificationSettingsService } from "./settings-service";
import { notificationStateService } from "./state-service";

vi.mock("@/lib/auth/with-any-auth", () => ({
  withAnyAuth:
    (
      handler: (
        context: unknown,
        request: NextRequest,
        params: Promise<Record<string, string>>
      ) => unknown
    ) =>
    (
      request: NextRequest,
      context: { params: Promise<Record<string, string>> }
    ) =>
      handler(
        {
          user: {
            id: "019c24db-a261-738f-8eff-ea275fb27471",
            organizationId: "68df578d-c667-7e21-8131-c2dd9071b493",
          },
          clerkOrgId: "org-fixture",
        },
        request,
        context.params
      ),
}));
vi.mock("./read-service", () => ({
  notificationReadService: {
    list: vi.fn(),
    get: vi.fn(),
    unreadCount: vi.fn(),
    myArtifacts: vi.fn(),
  },
}));
vi.mock("./settings-service", () => ({
  notificationSettingsService: {
    subscription: vi.fn(),
    subscribe: vi.fn(),
    unsubscribeThread: vi.fn(),
    preferences: vi.fn(),
    setPreference: vi.fn(),
  },
}));
vi.mock("./state-service", () => ({
  notificationStateService: { mutate: vi.fn(), remove: vi.fn() },
}));
vi.mock("./device-service", () => ({
  notificationDeviceService: {
    list: vi.fn(),
    register: vi.fn(),
    revoke: vi.fn(),
  },
}));
const context = {
  params: Promise.resolve({ id: "019c24db-a261-738f-8eff-ea275fb27472" }),
};

describe("notification routes", () => {
  it("maps a missing single-row read to 404", async () => {
    vi.mocked(notificationReadService.get).mockResolvedValue(null);
    expect(
      (
        await getRow(
          new NextRequest("http://localhost/notifications/id"),
          context
        )
      ).status
    ).toBe(404);
  });
  it("deletes the caller's notification by id", async () => {
    vi.mocked(notificationStateService.remove).mockResolvedValue(
      Result.ok({ changed: 1 })
    );
    expect(
      (
        await removeRow(
          new NextRequest("http://localhost/notifications/id", {
            method: "DELETE",
          }),
          context
        )
      ).status
    ).toBe(200);
    expect(notificationStateService.remove).toHaveBeenCalledWith(
      {
        organizationId: "68df578d-c667-7e21-8131-c2dd9071b493",
        userId: "019c24db-a261-738f-8eff-ea275fb27471",
      },
      "019c24db-a261-738f-8eff-ea275fb27472"
    );
  });
  it("maps a missing or foreign notification delete to 404", async () => {
    vi.mocked(notificationStateService.remove).mockResolvedValue(
      Result.err(Status.NotFound)
    );
    expect(
      (
        await removeRow(
          new NextRequest("http://localhost/notifications/id", {
            method: "DELETE",
          }),
          context
        )
      ).status
    ).toBe(404);
  });
  it("rejects a delete with a malformed id before calling the service", async () => {
    expect(
      (
        await removeRow(
          new NextRequest("http://localhost/notifications/x", {
            method: "DELETE",
          }),
          { params: Promise.resolve({ id: "not-a-uuid" }) }
        )
      ).status
    ).toBe(400);
    expect(notificationStateService.remove).not.toHaveBeenCalled();
  });
  it("maps a malformed cursor result to 400", async () => {
    vi.mocked(notificationReadService.list).mockResolvedValue(
      Result.err(Status.BadRequest)
    );
    expect(
      (
        await list(
          new NextRequest("http://localhost/notifications?cursor=bad"),
          context
        )
      ).status
    ).toBe(400);
  });
  it.each(["groupBy=project", "unread=true", "preset=owned_by_me"])(
    "rejects unsupported My Artifacts query %s",
    async (query) => {
      expect(
        (
          await artifacts(
            new NextRequest(
              `http://localhost/notifications/my-artifacts?${query}`
            ),
            context
          )
        ).status
      ).toBe(400);
      expect(notificationReadService.myArtifacts).not.toHaveBeenCalled();
    }
  );
  it("passes repeated My Artifacts status filters to the service", async () => {
    vi.mocked(notificationReadService.myArtifacts).mockResolvedValue(
      Result.ok({ items: [], nextCursor: null, statuses: [] })
    );
    expect(
      (
        await artifacts(
          new NextRequest(
            "http://localhost/notifications/my-artifacts?status=active&status=waiting"
          ),
          context
        )
      ).status
    ).toBe(200);
    expect(notificationReadService.myArtifacts).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ status: ["active", "waiting"] })
    );
  });
  it("returns the service's locked-type report", async () => {
    const report = {
      type: NotificationType.Mention,
      enabled: true,
      ignored: true,
    };
    vi.mocked(notificationSettingsService.setPreference).mockResolvedValue(
      Result.ok(report)
    );
    const response = await preference(
      new NextRequest("http://localhost/notifications/preferences", {
        method: "PUT",
        body: JSON.stringify({
          type: NotificationType.Mention,
          enabled: false,
        }),
      }),
      context
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      success: true,
      data: report,
    });
  });
});
