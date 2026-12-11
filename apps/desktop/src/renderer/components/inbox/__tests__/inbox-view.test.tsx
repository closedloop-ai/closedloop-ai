// @vitest-environment jsdom

import { ArtifactType } from "@repo/api/src/types/artifact";
import type { InboxArtifactTarget } from "@repo/app/inbox/components/inbox-v2-host";
import { cleanup, render, screen } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DesktopAuthStatus } from "../../../../shared/contracts";
import { hrefForNavId, NavId } from "../../../navigation/route-table";

const auth = vi.hoisted(() => ({ organizationId: "org_1" }));
const host = vi.hoisted(() => ({
  mounts: [] as string[],
  renderArtifact: undefined as ((target: unknown) => unknown) | undefined,
}));
const renderDesktopArtifact = vi.hoisted(() => vi.fn());

vi.mock("../../../shared-agent-sessions/desktop-auth-provider", () => ({
  useDesktopAuth: () => ({
    beginSignIn: vi.fn(),
    state: {
      organizationId: auth.organizationId,
      status: DesktopAuthStatus.Authenticated,
    },
  }),
}));
vi.mock("@repo/app/inbox/components/inbox-v2-host", () => ({
  InboxV2Host: ({
    renderArtifact,
  }: {
    renderArtifact: (target: unknown) => unknown;
  }) => {
    host.renderArtifact = renderArtifact;
    useEffect(() => {
      host.mounts.push(auth.organizationId);
    }, []);
    return <div data-testid="first-party-inbox" />;
  },
}));
vi.mock("../desktop-artifact-embed", () => ({ renderDesktopArtifact }));

import { InboxView } from "../inbox-view";

afterEach(() => {
  cleanup();
  auth.organizationId = "org_1";
  host.mounts.length = 0;
  host.renderArtifact = undefined;
  renderDesktopArtifact.mockReset();
});

describe("InboxView", () => {
  it("mounts the first-party Inbox with the Desktop artifact screens", () => {
    render(<InboxView />);

    expect(screen.getByTestId("first-party-inbox")).toBeTruthy();
    const target: InboxArtifactTarget = {
      id: "artifact-1",
      type: ArtifactType.Document,
      title: "Spec",
    };
    host.renderArtifact?.(target);
    expect(renderDesktopArtifact).toHaveBeenCalledWith(
      target,
      hrefForNavId(NavId.Inbox)
    );
  });

  it("remounts the Inbox when the signed-in organization changes", () => {
    const view = render(<InboxView />);
    auth.organizationId = "org_2";
    view.rerender(<InboxView />);

    expect(host.mounts).toEqual(["org_1", "org_2"]);
  });
});
