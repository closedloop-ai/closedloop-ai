import { DashboardContentState } from "@repo/app/insights/components/overview/dashboard-content-state";
import { DashboardTourAnchor } from "@repo/app/insights/components/overview/dashboard-tour-anchors";
import {
  mountAnchor,
  progressDots,
  restoreTourDom,
  stubMeasuredSize,
  stubScrollTo,
} from "@repo/app/onboarding/components/dashboard-tour/__tests__/dashboard-tour.test-helpers";
import { DASHBOARD_TOUR_STEPS } from "@repo/app/onboarding/components/dashboard-tour/dashboard-tour-steps";
import { TourCloseReason } from "@repo/app/onboarding/components/dashboard-tour/dashboard-tour-types";
import { DESKTOP_DOWNLOAD_TITLE } from "@repo/app/onboarding/lib/desktop-download-copy";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@repo/design-system/components/ui/dialog";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DashboardTourHost, useDashboardTourRun } from "../dashboard-tour-host";

const { tourProps, tourRendered } = vi.hoisted(() => ({
  tourProps: vi.fn(),
  tourRendered: vi.fn(),
}));

vi.mock(
  "@repo/app/onboarding/components/dashboard-tour/dashboard-tour",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("@repo/app/onboarding/components/dashboard-tour/dashboard-tour")
      >();
    return {
      ...actual,
      Tour: (props: Parameters<typeof actual.Tour>[0]) => {
        tourRendered(props.active);
        tourProps(props);
        return <actual.Tour {...props} />;
      },
    };
  }
);

const CANONICAL_ANCHOR_ORDER = [
  DashboardTourAnchor.Stats,
  DashboardTourAnchor.Impact,
  DashboardTourAnchor.Activity,
  DashboardTourAnchor.Sessions,
  DashboardTourAnchor.Models,
  DashboardTourAnchor.Prs,
];

const SKIP_TEXT_BUTTON = 1;

function closeOpenTour(reason: TourCloseReason): void {
  const props = tourProps.mock.lastCall?.[0] as
    | { onClose: (reason: TourCloseReason) => void }
    | undefined;
  if (!props) {
    throw new Error("no Tour was rendered to close");
  }
  props.onClose(reason);
}

function mountEveryAnchorMeasurable(): void {
  for (const anchor of CANONICAL_ANCHOR_ORDER) {
    stubMeasuredSize(mountAnchor(anchor), { width: 400, height: 120 });
  }
}

function mountGettingStartedMeasurable(): void {
  stubMeasuredSize(mountAnchor(DashboardTourAnchor.GettingStarted), {
    width: 400,
    height: 360,
  });
}

function renderHost({
  dashboardContentState = DashboardContentState.Ready,
  onDeferTour = () => undefined,
  onFinishTour = () => undefined,
  tourRequested = true,
}: {
  dashboardContentState?: DashboardContentState;
  onDeferTour?: () => void;
  onFinishTour?: () => void;
  tourRequested?: boolean;
} = {}) {
  return render(
    <HostHarness
      dashboardContentState={dashboardContentState}
      onDeferTour={onDeferTour}
      onFinishTour={onFinishTour}
      tourRequested={tourRequested}
    />
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  stubScrollTo();
  tourProps.mockClear();
  tourRendered.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
  restoreTourDom();
});

describe("DashboardTourHost — what opens the tour", () => {
  it("opens the six canonical beats for an enrolled account", () => {
    mountEveryAnchorMeasurable();

    const { container } = renderHost();

    expect(screen.getByRole("dialog")).toHaveAccessibleName(
      "Start with the headline metrics"
    );
    expect(progressDots(container)).toHaveLength(CANONICAL_ANCHOR_ORDER.length);
  });

  it("opens only the beats this dashboard actually renders", () => {
    for (const anchor of CANONICAL_ANCHOR_ORDER) {
      if (anchor !== DashboardTourAnchor.Activity) {
        stubMeasuredSize(mountAnchor(anchor), { width: 400, height: 120 });
      }
    }

    const { container } = renderHost();

    expect(progressDots(container)).toHaveLength(
      CANONICAL_ANCHOR_ORDER.length - 1
    );
  });

  it("opens the reduced run for an org that has no sessions yet", () => {
    mountGettingStartedMeasurable();

    const { container } = renderHost({
      dashboardContentState: DashboardContentState.Empty,
    });

    expect(screen.getByRole("dialog")).toHaveAccessibleName(
      DESKTOP_DOWNLOAD_TITLE
    );
    expect(progressDots(container)).toHaveLength(1);
  });
});

describe("DashboardTourHost — what keeps it shut", () => {
  it("does not arm on a page with nothing to ring", () => {
    const { container } = renderHost();

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(container.firstChild).toBeNull();
  });

  it("mounts the tour shut for a reader onboarding has not sent to it", () => {
    mountEveryAnchorMeasurable();

    renderHost({ tourRequested: false });

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(tourRendered).toHaveBeenCalledWith(false);
  });
});

describe("DashboardTourHost — waiting for the dashboard", () => {
  it("does not ring skeletons while the dashboard rows are still loading", () => {
    mountEveryAnchorMeasurable();

    renderHost({
      dashboardContentState: DashboardContentState.Loading,
    });

    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens once the dashboard reports it has finished drawing", () => {
    mountEveryAnchorMeasurable();
    const { rerender } = render(
      <HostHarness
        dashboardContentState={DashboardContentState.Loading}
        onDeferTour={() => undefined}
        onFinishTour={() => undefined}
        tourRequested
      />
    );
    expect(screen.queryByRole("dialog")).toBeNull();

    rerender(
      <HostHarness
        dashboardContentState={DashboardContentState.Ready}
        onDeferTour={() => undefined}
        onFinishTour={() => undefined}
        tourRequested
      />
    );

    expect(screen.getByRole("dialog")).toHaveAccessibleName(
      "Start with the headline metrics"
    );
  });

  it("walks every beat without holding Next", () => {
    mountEveryAnchorMeasurable();

    renderHost();

    for (const _beat of CANONICAL_ANCHOR_ORDER.slice(1)) {
      const next = screen.getByRole("button", { name: NEXT_BUTTON });
      expect(next.getAttribute("aria-disabled")).toBe("false");
      fireEvent.click(next);
    }
    expect(screen.getByRole("dialog")).toHaveAccessibleName(
      DASHBOARD_TOUR_STEPS.at(-1)?.title ?? ""
    );
  });

  it("keeps the run it opened when a dashboard with nothing to draw fills in", () => {
    mountGettingStartedMeasurable();
    mountEveryAnchorMeasurable();
    const { container, rerender } = render(
      <HostHarness
        dashboardContentState={DashboardContentState.Empty}
        onDeferTour={() => undefined}
        onFinishTour={() => undefined}
        tourRequested
      />
    );
    expect(progressDots(container)).toHaveLength(1);

    rerender(
      <HostHarness
        dashboardContentState={DashboardContentState.Ready}
        onDeferTour={() => undefined}
        onFinishTour={() => undefined}
        tourRequested
      />
    );

    expect(screen.getByRole("dialog")).toHaveAccessibleName(
      DESKTOP_DOWNLOAD_TITLE
    );
    expect(progressDots(container)).toHaveLength(1);
  });

  it("never arms on an empty dashboard whose own anchor is unmeasurable", () => {
    mountEveryAnchorMeasurable();

    renderHost({ dashboardContentState: DashboardContentState.Empty });

    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("DashboardTourHost — ending the run", () => {
  it("closes for good when the reader skips, with no dock button to fly into", () => {
    mountEveryAnchorMeasurable();

    renderHost();
    fireEvent.click(
      screen.getAllByRole("button", { name: "Skip tour" })[
        SKIP_TEXT_BUTTON
      ] as HTMLElement
    );

    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("records the finished run on the server when the reader dismisses it", () => {
    mountEveryAnchorMeasurable();
    const onFinishTour = vi.fn();

    renderHost({ onFinishTour });
    fireEvent.click(
      screen.getAllByRole("button", { name: "Skip tour" })[
        SKIP_TEXT_BUTTON
      ] as HTMLElement
    );

    expect(onFinishTour).toHaveBeenCalledTimes(1);
  });

  it("defers a tour the reader was never shown, rather than recording it", () => {
    mountEveryAnchorMeasurable();
    const onDeferTour = vi.fn();
    const onFinishTour = vi.fn();

    renderHost({ onDeferTour, onFinishTour });
    act(() => {
      closeOpenTour(TourCloseReason.Empty);
    });

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(onFinishTour).not.toHaveBeenCalled();
    expect(onDeferTour).toHaveBeenCalledTimes(1);
  });

  it("defers when an empty dashboard cannot even offer its own anchor", () => {
    mountEveryAnchorMeasurable();
    const onDeferTour = vi.fn();
    const onFinishTour = vi.fn();

    renderHost({
      dashboardContentState: DashboardContentState.Empty,
      onDeferTour,
      onFinishTour,
    });

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(onDeferTour).toHaveBeenCalledTimes(1);
    expect(onFinishTour).not.toHaveBeenCalled();
  });

  it("records the reduced run as finished when the reader ends it", () => {
    mountGettingStartedMeasurable();
    const onDeferTour = vi.fn();
    const onFinishTour = vi.fn();

    renderHost({
      dashboardContentState: DashboardContentState.Empty,
      onDeferTour,
      onFinishTour,
    });
    expect(screen.getByRole("dialog")).toHaveAccessibleName(
      DESKTOP_DOWNLOAD_TITLE
    );
    fireEvent.click(
      screen.getAllByRole("button", { name: "Skip tour" })[
        SKIP_TEXT_BUTTON
      ] as HTMLElement
    );

    expect(onFinishTour).toHaveBeenCalledTimes(1);
    expect(onDeferTour).not.toHaveBeenCalled();
  });

  it("defers, and never finishes, an empty page whose org has synced before", () => {
    mountGettingStartedMeasurable();
    mountEveryAnchorMeasurable();
    const onDeferTour = vi.fn();
    const onFinishTour = vi.fn();

    renderHost({
      dashboardContentState: DashboardContentState.Quiet,
      onDeferTour,
      onFinishTour,
    });

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(onDeferTour).toHaveBeenCalledTimes(1);
    expect(onFinishTour).not.toHaveBeenCalled();
  });

  it("records nothing at all when the dashboard failed to load", () => {
    mountEveryAnchorMeasurable();
    const onDeferTour = vi.fn();
    const onFinishTour = vi.fn();

    renderHost({
      dashboardContentState: DashboardContentState.Degraded,
      onDeferTour,
      onFinishTour,
    });

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(onDeferTour).not.toHaveBeenCalled();
    expect(onFinishTour).not.toHaveBeenCalled();
  });

  it("records the completion, and no deferral, when an opened run reports done", () => {
    mountEveryAnchorMeasurable();
    const onDeferTour = vi.fn();
    const onFinishTour = vi.fn();

    renderHost({ onDeferTour, onFinishTour });
    expect(screen.getByRole("dialog")).toHaveAccessibleName(
      "Start with the headline metrics"
    );
    act(() => {
      closeOpenTour(TourCloseReason.Done);
    });

    expect(onFinishTour).toHaveBeenCalledTimes(1);
    expect(onDeferTour).not.toHaveBeenCalled();
  });
});

describe("DashboardTourHost — waiting for a modal dialog (ISS-11919)", () => {
  it("holds the reduced run while a dialog is open and opens it once the dialog closes", () => {
    mountGettingStartedMeasurable();
    const { rerender } = render(
      <HostWithDialog
        dashboardContentState={DashboardContentState.Loading}
        dialogOpen
      />
    );

    rerender(
      <HostWithDialog
        dashboardContentState={DashboardContentState.Empty}
        dialogOpen
      />
    );

    expect(skipTourControls()).toHaveLength(0);
    expect(tourRendered).toHaveBeenLastCalledWith(false);

    rerender(
      <HostWithDialog
        dashboardContentState={DashboardContentState.Empty}
        dialogOpen={false}
      />
    );

    expect(tourRendered).toHaveBeenLastCalledWith(true);
    expect(screen.getByRole("dialog")).toHaveAccessibleName(
      DESKTOP_DOWNLOAD_TITLE
    );
  });

  it("holds the six-beat run while a dialog is open and opens it once the dialog closes", () => {
    mountEveryAnchorMeasurable();
    const { rerender } = render(
      <HostWithDialog
        dashboardContentState={DashboardContentState.Loading}
        dialogOpen
      />
    );

    rerender(
      <HostWithDialog
        dashboardContentState={DashboardContentState.Ready}
        dialogOpen
      />
    );

    expect(skipTourControls()).toHaveLength(0);
    expect(tourRendered).toHaveBeenLastCalledWith(false);

    rerender(
      <HostWithDialog
        dashboardContentState={DashboardContentState.Ready}
        dialogOpen={false}
      />
    );

    expect(tourRendered).toHaveBeenLastCalledWith(true);
    expect(screen.getByRole("dialog")).toHaveAccessibleName(
      "Start with the headline metrics"
    );
  });

  it("opens as before when the dialog is mounted but closed", () => {
    mountEveryAnchorMeasurable();

    render(
      <HostWithDialog
        dashboardContentState={DashboardContentState.Ready}
        dialogOpen={false}
      />
    );

    expect(tourRendered).toHaveBeenLastCalledWith(true);
    expect(skipTourControls()).not.toHaveLength(0);
  });
});

function HostHarness(props: Parameters<typeof useDashboardTourRun>[0]) {
  return <DashboardTourHost run={useDashboardTourRun(props)} />;
}

function HostWithDialog({
  dashboardContentState,
  dialogOpen,
}: {
  dashboardContentState: DashboardContentState;
  dialogOpen: boolean;
}) {
  return (
    <>
      <Dialog open={dialogOpen}>
        <DialogContent>
          <DialogTitle>Create team</DialogTitle>
          <DialogDescription>Name the team.</DialogDescription>
          <input aria-label="Team name" id="team-name" />
        </DialogContent>
      </Dialog>
      <HostHarness
        dashboardContentState={dashboardContentState}
        onDeferTour={() => undefined}
        onFinishTour={() => undefined}
        tourRequested
      />
    </>
  );
}

function skipTourControls(): HTMLElement[] {
  return screen.queryAllByRole("button", { hidden: true, name: "Skip tour" });
}

const NEXT_BUTTON = /Next/;
