import {
  DATA_SYNC_LEVELS,
  DataSyncLevel,
} from "@repo/api/src/types/data-sync-level";
import {
  OnboardingAnalyticsEvent,
  OnboardingAnalyticsPageName,
  OnboardingAnalyticsProperty,
} from "@repo/api/src/types/onboarding-analytics";
import { Surface } from "@repo/api/src/types/surface-analytics";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { findDataSyncLevelCopy } from "@repo/app/shared/lib/data-sync-copy";
import { installButtonClickTracker } from "@repo/app/shared/observability/button-click-tracker";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SyncObservabilityTier } from "../../../../shared/contracts";
import { DESKTOP_SHOW_REDACTED_SYNC_LEVEL_FEATURE_FLAG_KEY } from "../../../../shared/feature-flags-labs-detail";
import {
  IPC_WRAPPER_PHRASE,
  ipcWrappedError,
  LEAKY_IPC_CHANNEL,
} from "../../../__tests__/ipc-wrapper-error-fixture";
import { DataSyncTab } from "../data-sync-tab";

const originalDesktopApi = Object.getOwnPropertyDescriptor(
  window,
  "desktopApi"
);

const FULL_TRANSCRIPTS_RE = /Full transcripts/i;
const READ_FAILURE_RE = /Couldn't read your data sync level/i;
const RAISED_CONFIRMATION_RE = /Raised to Full transcripts/i;
const RADIOGROUP_NAME_RE = /data & sync level/i;
const REDACTED_RE = /Redacted sessions/i;
const OFF_OPTION_RE = /^off$/i;
const LOWERED_CONFIRMATION_RE = /Lowered to Off/i;
const SUCCESS_BADGE_CLASS = "text-success";

function renderWithRedactedFlag(enabled: boolean): void {
  const adapter = {
    useFeatureFlagEnabled: (key: string) =>
      key === DESKTOP_SHOW_REDACTED_SYNC_LEVEL_FEATURE_FLAG_KEY && enabled,
  };
  const wrapper = ({ children }: { children: ReactNode }) => (
    <FeatureFlagAdapterProvider adapter={adapter}>
      {children}
    </FeatureFlagAdapterProvider>
  );
  render(<DataSyncTab />, { wrapper });
}

function renderedLevelOrder(): string[] {
  return screen
    .getAllByRole("radio")
    .map((radio) => radio.id.slice(radio.id.lastIndexOf("-") + 1));
}

type DataSyncApi = {
  getSyncConsentRecord: ReturnType<typeof vi.fn>;
  getDataSyncLevel: ReturnType<typeof vi.fn>;
  setDataSyncLevel: ReturnType<typeof vi.fn>;
};

function installDesktopApi(overrides: Partial<DataSyncApi> = {}): DataSyncApi {
  const api: DataSyncApi = {
    getSyncConsentRecord: vi.fn(async () => ({
      bound: false,
      organizationId: null,
      tier: SyncObservabilityTier.Metadata,
    })),
    getDataSyncLevel: vi.fn(async () => ({ level: DataSyncLevel.Metadata })),
    setDataSyncLevel: vi.fn(async (level: DataSyncLevel) => ({ level })),
    ...overrides,
  };
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: api,
  });
  return api;
}

afterEach(() => {
  if (originalDesktopApi) {
    Object.defineProperty(window, "desktopApi", originalDesktopApi);
  } else {
    Reflect.deleteProperty(window, "desktopApi");
  }
  vi.restoreAllMocks();
});

describe("DataSyncTab graduated selector", () => {
  it.each([null, undefined])(
    "shows an unanswered %s tier separately from saved Off",
    async (tier) => {
      const api = installDesktopApi({
        getSyncConsentRecord: vi.fn(async () => ({
          tier,
          bound: false,
          organizationId: null,
        })),
        getDataSyncLevel: vi.fn(async () => ({ level: DataSyncLevel.Off })),
      });
      render(<DataSyncTab />);
      const message = await screen.findByText(
        "This device has not saved a sync choice yet. Choose a level below, then save it for this workspace."
      );
      expect(screen.queryByRole("radio", { checked: true })).toBeNull();
      const apply = screen.getByRole("button", { name: "Apply changes" });
      expect((apply as HTMLButtonElement).disabled).toBe(true);
      fireEvent.click(screen.getByRole("radio", { name: OFF_OPTION_RE }));
      expect(message.isConnected).toBe(true);
      expect(api.setDataSyncLevel).not.toHaveBeenCalled();
      fireEvent.click(apply);
      await waitFor(() =>
        expect(api.setDataSyncLevel).toHaveBeenCalledWith(DataSyncLevel.Off)
      );
      await waitFor(() => expect(message.isConnected).toBe(false));
      expect(
        screen.getByText("Current level").parentElement?.textContent
      ).toContain("Off");
    }
  );

  it("surfaces an unreadable consent record instead of showing the effective level as a choice", async () => {
    installDesktopApi({
      getSyncConsentRecord: vi.fn(async () => ({
        tier: "unknown",
        bound: false,
        organizationId: null,
      })),
    });
    render(<DataSyncTab />);
    expect(await screen.findByText(READ_FAILURE_RE)).not.toBeNull();
    expect(screen.queryByRole("radio")).toBeNull();
  });

  it("reads the current data sync level on mount", async () => {
    const api = installDesktopApi();
    render(<DataSyncTab />);
    await waitFor(() => expect(api.getDataSyncLevel).toHaveBeenCalled());
    await screen.findByText("Recommended");
  });

  it("renders one green Recommended pill, on the most-permissive level only", async () => {
    installDesktopApi();
    render(<DataSyncTab />);

    const recommended = await screen.findByText("Recommended");
    expect(recommended.className).toContain(SUCCESS_BADGE_CLASS);
    expect(recommended.querySelector("svg")).toBeNull();
    expect(screen.queryByText("Default")).toBeNull();
    expect(screen.getByText("Full transcripts")).not.toBeNull();
    expect(screen.getAllByText("Metadata only").length).toBeGreaterThan(0);
  });

  it("renders the recommended level first (ISS-5318)", async () => {
    installDesktopApi();
    render(<DataSyncTab />);
    await screen.findByText("Recommended");

    expect(renderedLevelOrder()).toEqual([
      DataSyncLevel.Full,
      DataSyncLevel.Metadata,
      DataSyncLevel.Off,
    ]);
  });

  it("persists a picked level through setDataSyncLevel and disables Apply until dirty", async () => {
    const api = installDesktopApi();
    render(<DataSyncTab />);

    await screen.findByText("Recommended");

    const applyButton = screen.getByRole("button", {
      name: "Apply changes",
    }) as HTMLButtonElement;
    expect(applyButton.disabled).toBe(true);

    fireEvent.click(screen.getByRole("radio", { name: FULL_TRANSCRIPTS_RE }));
    await waitFor(() => expect(applyButton.disabled).toBe(false));
    fireEvent.click(applyButton);

    await waitFor(() =>
      expect(api.setDataSyncLevel).toHaveBeenCalledWith(DataSyncLevel.Full)
    );
  });

  it("surfaces a read failure instead of asserting a guessed level", async () => {
    installDesktopApi({
      getDataSyncLevel: vi.fn(() => Promise.reject(new Error("ipc down"))),
    });
    render(<DataSyncTab />);
    await screen.findByText(READ_FAILURE_RE);
    expect(screen.queryByRole("radio")).toBeNull();
  });

  it("gives the radio group an accessible name", async () => {
    installDesktopApi();
    render(<DataSyncTab />);
    await screen.findByText("Recommended");
    expect(
      screen.getByRole("radiogroup", { name: RADIOGROUP_NAME_RE })
    ).not.toBeNull();
  });

  it("shows a directional confirmation after a successful Apply", async () => {
    installDesktopApi();
    render(<DataSyncTab />);
    await screen.findByText("Recommended");

    fireEvent.click(screen.getByRole("radio", { name: FULL_TRANSCRIPTS_RE }));
    fireEvent.click(screen.getByRole("button", { name: "Apply changes" }));

    await screen.findByText(RAISED_CONFIRMATION_RE);
  });

  it("the most-permissive-first order does not invert the raised/lowered confirmation", async () => {
    installDesktopApi();
    render(<DataSyncTab />);
    await screen.findByText("Recommended");

    fireEvent.click(screen.getByRole("radio", { name: OFF_OPTION_RE }));
    fireEvent.click(screen.getByRole("button", { name: "Apply changes" }));

    await screen.findByText(LOWERED_CONFIRMATION_RE);
  });

  it("hides the Redacted option when the show-Redacted Labs flag is off", async () => {
    installDesktopApi();
    renderWithRedactedFlag(false);
    await screen.findByText("Recommended");
    expect(screen.queryByText(REDACTED_RE)).toBeNull();
  });

  it("shows the Redacted option when the show-Redacted Labs flag is on", async () => {
    installDesktopApi();
    renderWithRedactedFlag(true);
    await screen.findByText(REDACTED_RE);
  });

  it("keeps a persisted Redacted level visible even when the flag is off", async () => {
    installDesktopApi({
      getDataSyncLevel: vi.fn(async () => ({ level: DataSyncLevel.Redacted })),
    });
    renderWithRedactedFlag(false);
    await screen.findByText(REDACTED_RE);
  });
});

describe("DataSyncTab — Electron IPC wrapper never reaches the user", () => {
  it("cleans a wrapped setDataSyncLevel rejection", async () => {
    installDesktopApi({
      setDataSyncLevel: vi.fn(() =>
        Promise.reject(ipcWrappedError("config file is read-only"))
      ),
    });
    render(<DataSyncTab />);
    await screen.findByText("Recommended");

    fireEvent.click(screen.getByRole("radio", { name: FULL_TRANSCRIPTS_RE }));
    fireEvent.click(screen.getByRole("button", { name: "Apply changes" }));

    const message = await screen.findByText("config file is read-only");
    expect(message.textContent).not.toContain(LEAKY_IPC_CHANNEL);
    expect(message.textContent).not.toContain(IPC_WRAPPER_PHRASE);
    expect(screen.queryByText(new RegExp(LEAKY_IPC_CHANNEL))).toBeNull();
  });
});

describe("DataSyncTab sync choice analytics (ISS-12228)", () => {
  it.each(DATA_SYNC_LEVELS)(
    "captures the selected %s on Apply changes",
    async (level) => {
      const previous =
        level === DataSyncLevel.Full ? DataSyncLevel.Off : DataSyncLevel.Full;
      const saved = Promise.resolve({ level });
      const api = installDesktopApi({
        getDataSyncLevel: vi.fn(async () => ({ level: previous })),
        setDataSyncLevel: vi.fn(() => saved),
      });
      renderWithRedactedFlag(true);
      await screen.findByText("Recommended");
      fireEvent.click(
        screen.getByRole("radio", { name: findDataSyncLevelCopy(level).title })
      );
      const capture = vi.fn();
      const tracker = installButtonClickTracker({
        document: globalThis.document,
        capture,
        surface: Surface.Desktop,
        getPage: () => ({
          pageName: OnboardingAnalyticsPageName.Settings,
          entry: "/settings",
        }),
      });
      try {
        await act(() => {
          fireEvent.click(
            screen.getByRole("button", { name: "Apply changes" })
          );
        });
        expect(api.setDataSyncLevel).toHaveBeenCalledExactlyOnceWith(level);
        expect(capture).toHaveBeenCalledExactlyOnceWith(
          OnboardingAnalyticsEvent.ButtonClicked,
          expect.objectContaining({
            [OnboardingAnalyticsProperty.SyncChoiceSelected]: level,
          })
        );
      } finally {
        tracker.dispose();
      }
    }
  );
});
