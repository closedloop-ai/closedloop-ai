// @vitest-environment jsdom

import { ChecklistItemId } from "@repo/api/src/types/onboarding";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  status: null as unknown,
  currentUser: { id: "user-1" } as { id: string } | undefined,
  orgId: "org_acme" as string | undefined,
  resizeObserved: [] as Element[],
}));

vi.mock("@repo/auth/client", () => ({
  useOrganization: () => ({
    organization: mocks.orgId === undefined ? null : { id: mocks.orgId },
  }),
}));

vi.mock("@repo/app/onboarding/hooks/use-onboarding", () => ({
  useOnboardingStatus: () => ({ data: mocks.status }),
}));
vi.mock("@repo/app/users/hooks/use-users", () => ({
  useCurrentUser: () => ({ data: mocks.currentUser }),
}));
vi.mock("@repo/app/organizations/components/invite-team-dialog", () => ({
  InviteTeamDialog: ({ open }: { open?: boolean }) =>
    open ? <div data-testid="invite-dialog" /> : null,
}));

import { WebFeatureFlagProvider } from "@/__tests__/helpers/web-feature-flag-provider";
import { InviteSpotlightHost } from "../invite-spotlight-host";

const SPOTLIGHT_LABEL = "Invite your team";
const MAYBE_LATER = /maybe later/i;
const INVITE_BUTTON = /^invite$/i;
const SUPPRESSION_KEY = "closedloop.invite-spotlight-dismissed.org_acme.user-1";
const ANCHOR_SELECTOR = `[data-checklist-item="${ChecklistItemId.InviteMembers}"]`;
const VIEWPORT_HEIGHT = 768;
const ANCHOR_TOP = 700;

function mountAnchor() {
  const list = document.createElement("div");
  list.setAttribute("data-checklist-items", "");
  const link = document.createElement("a");
  const anchor = document.createElement("div");
  anchor.setAttribute("data-checklist-item", ChecklistItemId.InviteMembers);
  link.append(anchor);
  list.append(link);
  document.body.append(list);
  return anchor;
}

function setStatus(
  overrides: {
    wizardCompleted?: boolean;
    checklistDismissed?: boolean;
    inviteCompleted?: boolean;
  } = {}
) {
  mocks.status = {
    wizardCompleted: overrides.wizardCompleted ?? true,
    checklistDismissed: overrides.checklistDismissed ?? false,
    checklist: [
      {
        id: ChecklistItemId.InviteMembers,
        label: "Invite team members",
        description: "Add colleagues to your organization",
        completed: overrides.inviteCompleted ?? false,
      },
    ],
  };
}

describe("InviteSpotlightHost", () => {
  beforeEach(() => {
    mocks.currentUser = { id: "user-1" };
    mocks.orgId = "org_acme";
    mocks.resizeObserved = [];
    setStatus();
    localStorage.clear();
    mountAnchor();
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      value: VIEWPORT_HEIGHT,
    });
  });

  afterEach(() => {
    localStorage.clear();
    document.body.replaceChildren();
    vi.unstubAllGlobals();
  });

  it("nudges toward the invite row when there is something to nudge toward", () => {
    render(<InviteSpotlightHost />, { wrapper: WebFeatureFlagProvider });

    expect(screen.getByLabelText(SPOTLIGHT_LABEL)).toBeTruthy();
  });

  it("does not fire once the user has already invited someone", () => {
    setStatus({ inviteCompleted: true });

    render(<InviteSpotlightHost />, { wrapper: WebFeatureFlagProvider });

    expect(screen.queryByLabelText(SPOTLIGHT_LABEL)).toBeNull();
  });

  it("does not fire when the checklist that carries its anchor is dismissed", () => {
    setStatus({ checklistDismissed: true });

    render(<InviteSpotlightHost />, { wrapper: WebFeatureFlagProvider });

    expect(screen.queryByLabelText(SPOTLIGHT_LABEL)).toBeNull();
  });

  it("renders nothing when the anchor is absent instead of pinning a loose card", () => {
    document.body.replaceChildren();

    render(<InviteSpotlightHost />, { wrapper: WebFeatureFlagProvider });

    expect(screen.queryByLabelText(SPOTLIGHT_LABEL)).toBeNull();
  });

  it("suppresses per user on Maybe later, and stays suppressed on remount", () => {
    const { unmount } = render(<InviteSpotlightHost />, {
      wrapper: WebFeatureFlagProvider,
    });

    fireEvent.click(screen.getByRole("button", { name: MAYBE_LATER }));
    expect(screen.queryByLabelText(SPOTLIGHT_LABEL)).toBeNull();
    expect(localStorage.getItem(SUPPRESSION_KEY)).toBeTruthy();

    unmount();
    document.body.replaceChildren();
    mountAnchor();
    render(<InviteSpotlightHost />, { wrapper: WebFeatureFlagProvider });
    expect(screen.queryByLabelText(SPOTLIGHT_LABEL)).toBeNull();
  });

  it("keeps one user's dismissal off another user's screen", () => {
    localStorage.setItem(SUPPRESSION_KEY, new Date().toISOString());
    mocks.currentUser = { id: "user-2" };

    render(<InviteSpotlightHost />, { wrapper: WebFeatureFlagProvider });

    expect(screen.getByLabelText(SPOTLIGHT_LABEL)).toBeTruthy();
  });

  it("still asks in a second org the user has not answered for", () => {
    localStorage.setItem(SUPPRESSION_KEY, new Date().toISOString());
    mocks.orgId = "org_other";

    render(<InviteSpotlightHost />, { wrapper: WebFeatureFlagProvider });

    expect(screen.getByLabelText(SPOTLIGHT_LABEL)).toBeTruthy();
  });

  it("opens the invite dialog and retires the nudge behind it", () => {
    render(<InviteSpotlightHost />, { wrapper: WebFeatureFlagProvider });

    fireEvent.click(screen.getByRole("button", { name: INVITE_BUTTON }));

    expect(screen.getByTestId("invite-dialog")).toBeTruthy();
    expect(screen.queryByLabelText(SPOTLIGHT_LABEL)).toBeNull();
  });

  it("dismisses on Escape", () => {
    render(<InviteSpotlightHost />, { wrapper: WebFeatureFlagProvider });

    fireEvent.keyDown(window, { key: "Escape" });

    expect(screen.queryByLabelText(SPOTLIGHT_LABEL)).toBeNull();
  });

  it("watches the list for moves no scroll or resize reports", () => {
    class StubResizeObserver {
      observe(target: Element) {
        mocks.resizeObserved.push(target);
      }
      disconnect() {}
      unobserve() {}
    }
    vi.stubGlobal("ResizeObserver", StubResizeObserver);

    render(<InviteSpotlightHost />, { wrapper: WebFeatureFlagProvider });

    const anchor = document.querySelector(ANCHOR_SELECTOR);
    expect(mocks.resizeObserved).toContain(
      document.querySelector("[data-checklist-items]")
    );
    expect(mocks.resizeObserved).not.toContain(anchor?.parentElement);
    expect(mocks.resizeObserved).toContain(anchor);
  });

  it("leaves the page clickable — the dim never swallows a click", () => {
    const { container } = render(<InviteSpotlightHost />, {
      wrapper: WebFeatureFlagProvider,
    });

    const dim = container.querySelector("[aria-hidden='true']");
    expect(dim?.className).toContain("pointer-events-none");
  });

  it("dims with a fixed scrim, not one that inverts with the theme", () => {
    const { container } = render(<InviteSpotlightHost />, {
      wrapper: WebFeatureFlagProvider,
    });

    const dim = container.querySelector<HTMLElement>("[aria-hidden='true']");
    expect(dim?.style.boxShadow).toContain("rgb(0 0 0 / 0.5)");
  });

  it("flips the card above an anchor that sits near the bottom", () => {
    const anchor = document.querySelector<HTMLElement>(
      `[data-checklist-item="${ChecklistItemId.InviteMembers}"]`
    );
    if (anchor) {
      anchor.getBoundingClientRect = () =>
        ({ top: 700, left: 40, width: 300, height: 40 }) as DOMRect;
    }

    render(<InviteSpotlightHost />, { wrapper: WebFeatureFlagProvider });

    const card = screen.getByLabelText(SPOTLIGHT_LABEL) as HTMLElement;
    const top = Number.parseFloat(card.style.top);
    expect(top).toBeLessThan(ANCHOR_TOP);
    expect(top).toBeGreaterThanOrEqual(0);
  });
});
