import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type React from "react";
import { describe, expect, it, vi } from "vitest";
import {
  IPC_WRAPPER_PHRASE,
  ipcWrappedError,
  LEAKY_IPC_CHANNEL,
} from "../../../__tests__/ipc-wrapper-error-fixture";
import { AgentCoachingTips } from "../agent-coaching-tips";
import type {
  AgentCoachingApi,
  AgentCoachingGroundedMetrics,
  AgentCoachingTip,
  CoachingPackInfo,
} from "../agent-coaching-types";
import { makeGroundedMetrics } from "./grounded-metrics-factory";

const NEXT_BUTTON_PATTERN = /Next/;
const NO_TIPS_PATTERN = /No coaching tips right now/;
const POWERED_BY_PATTERN = /Powered by/;
const NO_NEW_TIPS_PATTERN = /No new tips right now/;
const DRAFT_BODY_PATTERN = /Move repeated shell probes into a reusable skill/;
const ARTIFACT_PATTERN = /nightly-review-preflight/;

vi.mock("@closedloop-ai/design-system/components/ui/badge", () => ({
  Badge: ({ children }: { children: React.ReactNode }) => (
    <span>{children}</span>
  ),
}));

vi.mock("@closedloop-ai/design-system/components/ui/button", () => ({
  Button: ({
    children,
    ...props
  }: React.ButtonHTMLAttributes<HTMLButtonElement>) => (
    <button {...props}>{children}</button>
  ),
}));

describe("AgentCoachingTips", () => {
  it("previews the artifact on draft without clearing the tip", async () => {
    const api: AgentCoachingApi = {
      loadTips: vi.fn(() => loaded([makeTip()])),
      recordFeedback: vi.fn(() => Promise.resolve()),
    };

    render(<AgentCoachingTips api={api} />);

    await screen.findByText("Move repeated shell probes into a reusable skill");

    fireEvent.click(screen.getByRole("button", { name: "Details" }));
    await waitFor(() =>
      expect(api.recordFeedback).toHaveBeenCalledWith(
        expect.objectContaining({
          action: "details_opened",
          tipId: "shell-probe-reusable-skill",
        })
      )
    );

    fireEvent.click(screen.getByRole("button", { name: "Draft skill" }));
    await waitFor(() =>
      expect(api.recordFeedback).toHaveBeenCalledWith(
        expect.objectContaining({
          action: "action_clicked",
          actionId: "draft-command-wrapper",
          tipId: "shell-probe-reusable-skill",
        })
      )
    );

    await screen.findByText("Drafted artifact");
    expect(
      screen.getByText("Move repeated shell probes into a reusable skill")
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Draft skill" })).toBeTruthy();
  });

  it("drafts and surfaces a concrete artifact when a draft action is used", async () => {
    const api: AgentCoachingApi = {
      loadTips: vi.fn(() => loaded([makeTip()])),
      recordFeedback: vi.fn(() => Promise.resolve()),
    };

    render(<AgentCoachingTips api={api} />);
    await screen.findByText("Move repeated shell probes into a reusable skill");
    fireEvent.click(screen.getByRole("button", { name: "Details" }));

    fireEvent.click(await screen.findByRole("button", { name: "Draft skill" }));

    await screen.findByText("Drafted artifact");
    expect(screen.getAllByText(DRAFT_BODY_PATTERN).length).toBeGreaterThan(1);
  });

  it("shows the generator's proposedArtifact verbatim as the draft", async () => {
    const artifact =
      "name: nightly-review-preflight\nsteps:\n  - git fetch origin\n  - gh pr checks";
    const api: AgentCoachingApi = {
      loadTips: vi.fn(() => loaded([makeTip({ proposedArtifact: artifact })])),
      recordFeedback: vi.fn(() => Promise.resolve()),
    };

    render(<AgentCoachingTips api={api} />);
    await screen.findByText("Move repeated shell probes into a reusable skill");
    fireEvent.click(screen.getByRole("button", { name: "Details" }));
    fireEvent.click(await screen.findByRole("button", { name: "Draft skill" }));

    const draft = await screen.findByText(ARTIFACT_PATTERN);
    expect(draft.textContent).toContain("name: nightly-review-preflight");
  });

  it("reviews then installs an artifact via the harness on confirm_then_apply", async () => {
    const installArtifact = vi.fn(() =>
      Promise.resolve("Created skill at .claude/skills/foo")
    );
    const api: AgentCoachingApi = {
      installArtifact,
      loadTips: vi.fn(() => loaded([makeTip({ actions: [applyAction()] })])),
      recordFeedback: vi.fn(() => Promise.resolve()),
    };

    render(<AgentCoachingTips api={api} />);
    await screen.findByText("Move repeated shell probes into a reusable skill");
    fireEvent.click(screen.getByRole("button", { name: "Details" }));

    fireEvent.click(await screen.findByRole("button", { name: "Apply skill" }));
    await screen.findByText("Drafted artifact");
    expect(installArtifact).not.toHaveBeenCalled();

    fireEvent.click(
      await screen.findByRole("button", { name: "Install (Apply skill)" })
    );
    await waitFor(() => expect(installArtifact).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(screen.queryByText("Drafted artifact")).toBeNull()
    );
    expect(
      screen.queryByRole("button", { name: "Install (Apply skill)" })
    ).toBeNull();
  });

  it("installs the artifact even when recording feedback fails", async () => {
    const installArtifact = vi.fn(() =>
      Promise.resolve("Created skill at .claude/skills/foo")
    );
    const api: AgentCoachingApi = {
      installArtifact,
      loadTips: vi.fn(() => loaded([makeTip({ actions: [applyAction()] })])),
      recordFeedback: vi.fn((event) =>
        event.action === "action_clicked"
          ? Promise.reject(new Error("feedback offline"))
          : Promise.resolve()
      ),
    };

    render(<AgentCoachingTips api={api} />);
    await screen.findByText("Move repeated shell probes into a reusable skill");
    fireEvent.click(screen.getByRole("button", { name: "Details" }));

    fireEvent.click(await screen.findByRole("button", { name: "Apply skill" }));
    await screen.findByText("Drafted artifact");

    fireEvent.click(
      await screen.findByRole("button", { name: "Install (Apply skill)" })
    );

    await waitFor(() => expect(installArtifact).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(screen.queryByText("Drafted artifact")).toBeNull()
    );
  });

  it("keeps the draft visible and surfaces the error when install fails", async () => {
    const installArtifact = vi.fn(() =>
      Promise.reject(new Error("harness offline"))
    );
    const api: AgentCoachingApi = {
      installArtifact,
      loadTips: vi.fn(() => loaded([makeTip({ actions: [applyAction()] })])),
      recordFeedback: vi.fn(() => Promise.resolve()),
    };

    render(<AgentCoachingTips api={api} />);
    await screen.findByText("Move repeated shell probes into a reusable skill");
    fireEvent.click(screen.getByRole("button", { name: "Details" }));
    fireEvent.click(await screen.findByRole("button", { name: "Apply skill" }));
    await screen.findByText("Drafted artifact");

    fireEvent.click(
      await screen.findByRole("button", { name: "Install (Apply skill)" })
    );

    await screen.findByText("Install failed: harness offline");
    expect(screen.getByText("Drafted artifact")).toBeTruthy();
  });

  it("clears the drafted artifact panel when navigating to the next tip", async () => {
    const api: AgentCoachingApi = {
      loadTips: vi.fn(() =>
        loaded([
          makeTip(),
          makeTip({ id: "second-tip", title: "Second coaching tip" }),
        ])
      ),
      recordFeedback: vi.fn(() => Promise.resolve()),
    };

    render(<AgentCoachingTips api={api} />);
    await screen.findByText("Move repeated shell probes into a reusable skill");

    fireEvent.click(screen.getByRole("button", { name: "Details" }));
    fireEvent.click(await screen.findByRole("button", { name: "Draft skill" }));
    await screen.findByText("Drafted artifact");

    fireEvent.click(screen.getByRole("button", { name: NEXT_BUTTON_PATTERN }));
    await screen.findByText("Second coaching tip");
    expect(screen.queryByText("Drafted artifact")).toBeNull();
  });

  it("clears the drafted artifact panel when the drafted tip is dismissed", async () => {
    const api: AgentCoachingApi = {
      loadTips: vi.fn(() =>
        loaded([
          makeTip(),
          makeTip({ id: "second-tip", title: "Second coaching tip" }),
        ])
      ),
      recordFeedback: vi.fn(() => Promise.resolve()),
    };

    render(<AgentCoachingTips api={api} />);
    await screen.findByText("Move repeated shell probes into a reusable skill");

    fireEvent.click(screen.getByRole("button", { name: "Details" }));
    fireEvent.click(await screen.findByRole("button", { name: "Draft skill" }));
    await screen.findByText("Drafted artifact");

    fireEvent.click(
      screen.getByRole("button", { name: "Dismiss coaching tip" })
    );
    await screen.findByText("Second coaching tip");
    expect(screen.queryByText("Drafted artifact")).toBeNull();
  });

  it("passes the action kind to installArtifact on Apply", async () => {
    const installArtifact = vi.fn(() =>
      Promise.resolve("Installed skill at ~/.claude/skills/foo/SKILL.md")
    );
    const api: AgentCoachingApi = {
      installArtifact,
      loadTips: vi.fn(() =>
        loaded([
          makeTip({
            actions: [{ ...applyAction(), kind: "create-new-file" as const }],
          }),
        ])
      ),
      recordFeedback: vi.fn(() => Promise.resolve()),
    };

    render(<AgentCoachingTips api={api} />);
    await screen.findByText("Move repeated shell probes into a reusable skill");
    fireEvent.click(screen.getByRole("button", { name: "Details" }));
    fireEvent.click(await screen.findByRole("button", { name: "Apply skill" }));
    const draftPanel = await screen.findByText("Drafted artifact");
    const draftText = draftPanel.parentElement?.querySelector("pre")
      ?.textContent as string;
    expect(draftText).toContain(
      "Move repeated shell probes into a reusable skill"
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Install (Apply skill)" })
    );

    await waitFor(() => expect(installArtifact).toHaveBeenCalledTimes(1));
    expect(installArtifact).toHaveBeenCalledWith(
      draftText,
      undefined,
      "create-new-file"
    );
  });

  it("defaults an absent action kind to create-new-file on Apply", async () => {
    const installArtifact = vi.fn(() => Promise.resolve("Installed."));
    const api: AgentCoachingApi = {
      installArtifact,
      loadTips: vi.fn(() => loaded([makeTip({ actions: [applyAction()] })])),
      recordFeedback: vi.fn(() => Promise.resolve()),
    };

    render(<AgentCoachingTips api={api} />);
    await screen.findByText("Move repeated shell probes into a reusable skill");
    fireEvent.click(screen.getByRole("button", { name: "Details" }));
    fireEvent.click(await screen.findByRole("button", { name: "Apply skill" }));
    const draftPanel = await screen.findByText("Drafted artifact");
    const draftText = draftPanel.parentElement?.querySelector("pre")
      ?.textContent as string;
    expect(draftText).toContain(
      "Move repeated shell probes into a reusable skill"
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Install (Apply skill)" })
    );

    await waitFor(() => expect(installArtifact).toHaveBeenCalledTimes(1));
    expect(installArtifact).toHaveBeenCalledWith(
      draftText,
      undefined,
      "create-new-file"
    );
  });

  it("passes the edit-existing kind through resolveApplyKind to installArtifact", async () => {
    const installArtifact = vi.fn(() =>
      Promise.resolve("Edited file at src/lib/helper.ts")
    );
    const api: AgentCoachingApi = {
      installArtifact,
      loadTips: vi.fn(() =>
        loaded([
          makeTip({
            actions: [{ ...applyAction(), kind: "edit-existing" as const }],
          }),
        ])
      ),
      recordFeedback: vi.fn(() => Promise.resolve()),
    };

    render(<AgentCoachingTips api={api} />);
    await screen.findByText("Move repeated shell probes into a reusable skill");
    fireEvent.click(screen.getByRole("button", { name: "Details" }));
    fireEvent.click(await screen.findByRole("button", { name: "Apply skill" }));
    await screen.findByText("Drafted artifact");
    fireEvent.click(
      await screen.findByRole("button", { name: "Install (Apply skill)" })
    );

    await waitFor(() => expect(installArtifact).toHaveBeenCalledTimes(1));
    expect(installArtifact).toHaveBeenCalledWith(
      expect.any(String),
      undefined,
      "edit-existing"
    );
  });

  it("clears a tip on dismiss and shows the next", async () => {
    const api: AgentCoachingApi = {
      loadTips: vi.fn(() =>
        loaded([
          makeTip(),
          makeTip({ id: "second-tip", title: "Second coaching tip" }),
        ])
      ),
      recordFeedback: vi.fn(() => Promise.resolve()),
    };

    render(<AgentCoachingTips api={api} />);
    await screen.findByText("Move repeated shell probes into a reusable skill");

    fireEvent.click(
      screen.getByRole("button", { name: "Dismiss coaching tip" })
    );

    await screen.findByText("Second coaching tip");
    expect(
      screen.queryByText("Move repeated shell probes into a reusable skill")
    ).toBeNull();
  });

  it("clears the tip on dismiss even when recording feedback fails", async () => {
    const api: AgentCoachingApi = {
      loadTips: vi.fn(() =>
        loaded([
          makeTip(),
          makeTip({ id: "second-tip", title: "Second coaching tip" }),
        ])
      ),
      recordFeedback: vi.fn(() =>
        Promise.reject(new Error("feedback offline"))
      ),
    };

    render(<AgentCoachingTips api={api} />);
    await screen.findByText("Move repeated shell probes into a reusable skill");

    fireEvent.click(
      screen.getByRole("button", { name: "Dismiss coaching tip" })
    );

    await screen.findByText("Second coaching tip");
    expect(
      screen.queryByText("Move repeated shell probes into a reusable skill")
    ).toBeNull();
  });

  it("appends fresh tips on Get More Tips without resurrecting earlier ones", async () => {
    const loadTips = vi
      .fn()
      .mockResolvedValueOnce(await loaded([makeTip()]))
      .mockResolvedValueOnce(
        await loaded([
          makeTip({ id: "extra-tip", title: "Extra coaching tip" }),
        ])
      );
    const api: AgentCoachingApi = {
      loadTips,
      recordFeedback: vi.fn(() => Promise.resolve()),
    };

    render(<AgentCoachingTips api={api} />);
    await screen.findByText("Move repeated shell probes into a reusable skill");
    expect(screen.getByText("Tip 1 of 1")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Get more tips" }));

    await screen.findByText("Tip 1 of 2");
    expect(loadTips).toHaveBeenCalledTimes(2);
  });

  it("does not resurrect a dismissed tip on Get More Tips when its feedback failed", async () => {
    const loadTips = vi
      .fn()
      .mockResolvedValueOnce(await loaded([makeTip()]))
      .mockResolvedValueOnce(await loaded([makeTip()]));
    const api: AgentCoachingApi = {
      loadTips,
      recordFeedback: vi.fn(() =>
        Promise.reject(new Error("feedback offline"))
      ),
    };

    render(<AgentCoachingTips api={api} />);
    await screen.findByText("Move repeated shell probes into a reusable skill");

    fireEvent.click(
      screen.getByRole("button", { name: "Dismiss coaching tip" })
    );
    await waitFor(() =>
      expect(
        screen.queryByText("Move repeated shell probes into a reusable skill")
      ).toBeNull()
    );

    fireEvent.click(screen.getByRole("button", { name: "Get more tips" }));

    await screen.findByText(NO_NEW_TIPS_PATTERN);
    expect(
      screen.queryByText("Move repeated shell probes into a reusable skill")
    ).toBeNull();
    expect(loadTips).toHaveBeenCalledTimes(2);
  });

  it("does not resurrect a tip cleared while Get More Tips is in flight", async () => {
    let resolveSecond!: (value: Awaited<ReturnType<typeof loaded>>) => void;
    const secondLoad = new Promise<Awaited<ReturnType<typeof loaded>>>(
      (resolve) => {
        resolveSecond = resolve;
      }
    );
    const loadTips = vi
      .fn()
      .mockReturnValueOnce(loaded([makeTip()]))
      .mockReturnValueOnce(secondLoad);
    const api: AgentCoachingApi = {
      loadTips,
      recordFeedback: vi.fn(() => Promise.resolve()),
    };

    render(<AgentCoachingTips api={api} />);
    await screen.findByText("Move repeated shell probes into a reusable skill");

    fireEvent.click(screen.getByRole("button", { name: "Get more tips" }));

    fireEvent.click(
      screen.getByRole("button", { name: "Dismiss coaching tip" })
    );
    await waitFor(() =>
      expect(
        screen.queryByText("Move repeated shell probes into a reusable skill")
      ).toBeNull()
    );

    resolveSecond({
      activePack: null,
      groundedMetrics: null,
      tips: [makeTip()],
    });

    await screen.findByText(NO_NEW_TIPS_PATTERN);
    expect(
      screen.queryByText("Move repeated shell probes into a reusable skill")
    ).toBeNull();
    expect(loadTips).toHaveBeenCalledTimes(2);
  });

  it("keeps the bar and an empty hint once the only tip is cleared, without auto-refetch", async () => {
    const loadTips = vi.fn(() => loaded([makeTip()]));
    const api: AgentCoachingApi = {
      loadTips,
      recordFeedback: vi.fn(() => Promise.resolve()),
    };

    render(<AgentCoachingTips api={api} />);
    await screen.findByText("Move repeated shell probes into a reusable skill");

    fireEvent.click(
      screen.getByRole("button", { name: "Dismiss coaching tip" })
    );

    await waitFor(() =>
      expect(
        screen.queryByText("Move repeated shell probes into a reusable skill")
      ).toBeNull()
    );
    expect(screen.getByRole("button", { name: "Get more tips" })).toBeTruthy();
    expect(screen.getByText(NO_TIPS_PATTERN)).toBeTruthy();
    expect(loadTips).toHaveBeenCalledTimes(1);
  });

  it("shows a 'Powered by <pack>' badge when a coaching pack is active", async () => {
    const api: AgentCoachingApi = {
      loadTips: vi.fn(() =>
        loaded([makeTip()], {
          name: "token-coach",
          displayName: "Token Coach",
          version: "1.0.0",
          description: null,
          signals: ["a signal"],
        })
      ),
      recordFeedback: vi.fn(() => Promise.resolve()),
    };

    render(<AgentCoachingTips api={api} />);

    await screen.findByText("Powered by Token Coach");
  });

  it("renders no pack badge when the built-in signals are in effect", async () => {
    const api: AgentCoachingApi = {
      loadTips: vi.fn(() => loaded([makeTip()])),
      recordFeedback: vi.fn(() => Promise.resolve()),
    };

    render(<AgentCoachingTips api={api} />);
    await screen.findByText("Move repeated shell probes into a reusable skill");
    expect(screen.queryByText(POWERED_BY_PATTERN)).toBeNull();
  });

  it("shows a 'no new tips' notice when Get More Tips finds nothing new", async () => {
    const loadTips = vi.fn(() => loaded([makeTip()]));
    const api: AgentCoachingApi = {
      loadTips,
      recordFeedback: vi.fn(() => Promise.resolve()),
    };

    render(<AgentCoachingTips api={api} />);
    await screen.findByText("Move repeated shell probes into a reusable skill");

    fireEvent.click(screen.getByRole("button", { name: "Get more tips" }));

    await screen.findByText(NO_NEW_TIPS_PATTERN);
    expect(loadTips).toHaveBeenCalledTimes(2);
  });

  it("defers generation on an empty corpus and reloads once local activity lands", async () => {
    const unsubscribe = vi.fn();
    const subscribeToActivity = vi.fn((_cb: () => void) => unsubscribe);
    const loadTips = vi
      .fn()
      .mockResolvedValueOnce(await loaded([]))
      .mockResolvedValueOnce(await loaded([makeTip()]));
    const api: AgentCoachingApi = {
      loadTips,
      recordFeedback: vi.fn(() => Promise.resolve()),
      subscribeToActivity,
    };

    render(<AgentCoachingTips api={api} />);

    await screen.findByText(NO_TIPS_PATTERN);
    expect(loadTips).toHaveBeenCalledTimes(1);
    expect(subscribeToActivity).toHaveBeenCalledTimes(1);

    subscribeToActivity.mock.calls[0][0]();
    await screen.findByText("Move repeated shell probes into a reusable skill");
    expect(loadTips).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(unsubscribe).toHaveBeenCalledTimes(1));
  });

  it("stops waiting when the first load already reflects real activity", async () => {
    const unsubscribe = vi.fn();
    const subscribeToActivity = vi.fn((_cb: () => void) => unsubscribe);
    const loadTips = vi.fn(() =>
      loaded(
        [],
        null,
        makeGroundedMetrics({
          sessionsAnalyzed: 2,
          eventsAnalyzed: 40,
          totalInputTokens: 20_000,
          totalOutputTokens: 5000,
          totalTokens: 25_000,
        })
      )
    );
    const api: AgentCoachingApi = {
      loadTips,
      recordFeedback: vi.fn(() => Promise.resolve()),
      subscribeToActivity,
    };

    render(<AgentCoachingTips api={api} />);

    await screen.findByText(NO_TIPS_PATTERN);
    await waitFor(() => expect(unsubscribe).toHaveBeenCalledTimes(1));

    subscribeToActivity.mock.calls[0][0]();
    expect(loadTips).toHaveBeenCalledTimes(1);
  });

  it("unsubscribes from activity on unmount", async () => {
    const unsubscribe = vi.fn();
    const api: AgentCoachingApi = {
      loadTips: vi.fn(() => loaded([])),
      recordFeedback: vi.fn(() => Promise.resolve()),
      subscribeToActivity: vi.fn(() => unsubscribe),
    };

    const { unmount } = render(<AgentCoachingTips api={api} />);
    await screen.findByText(NO_TIPS_PATTERN);

    unmount();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  it("reconciles activity that lands during the initial in-flight load", async () => {
    const subscribeToActivity = vi.fn((_cb: () => void) => vi.fn());
    const firstLoad = deferredLoad([]);
    const loadTips = vi
      .fn()
      .mockReturnValueOnce(firstLoad.promise)
      .mockReturnValueOnce(loaded([makeTip()]));
    const api: AgentCoachingApi = {
      loadTips,
      recordFeedback: vi.fn(() => Promise.resolve()),
      subscribeToActivity,
    };

    render(<AgentCoachingTips api={api} />);

    await waitFor(() => expect(loadTips).toHaveBeenCalledTimes(1));
    subscribeToActivity.mock.calls[0][0]();

    firstLoad.resolve([]);
    await screen.findByText("Move repeated shell probes into a reusable skill");
    expect(loadTips).toHaveBeenCalledTimes(2);
  });

  it("coalesces a burst of in-flight pushes into a single follow-up load", async () => {
    const subscribeToActivity = vi.fn((_cb: () => void) => vi.fn());
    const firstLoad = deferredLoad([]);
    const loadTips = vi
      .fn()
      .mockReturnValueOnce(firstLoad.promise)
      .mockReturnValueOnce(loaded([makeTip()]));
    const api: AgentCoachingApi = {
      loadTips,
      recordFeedback: vi.fn(() => Promise.resolve()),
      subscribeToActivity,
    };

    render(<AgentCoachingTips api={api} />);
    await waitFor(() => expect(loadTips).toHaveBeenCalledTimes(1));

    const push = subscribeToActivity.mock.calls[0][0];
    push();
    push();
    push();

    firstLoad.resolve([]);
    await screen.findByText("Move repeated shell probes into a reusable skill");
    expect(loadTips).toHaveBeenCalledTimes(2);
  });

  it("surfaces a failed initial load and retries on the next activity push", async () => {
    const subscribeToActivity = vi.fn((_cb: () => void) => vi.fn());
    const loadTips = vi
      .fn()
      .mockRejectedValueOnce(new Error("db offline"))
      .mockReturnValueOnce(loaded([makeTip()]));
    const api: AgentCoachingApi = {
      loadTips,
      recordFeedback: vi.fn(() => Promise.resolve()),
      subscribeToActivity,
    };

    render(<AgentCoachingTips api={api} />);

    await screen.findByText(NO_TIPS_PATTERN);
    await waitFor(() => expect(loadTips).toHaveBeenCalledTimes(1));

    subscribeToActivity.mock.calls[0][0]();
    await screen.findByText("Move repeated shell probes into a reusable skill");
    expect(loadTips).toHaveBeenCalledTimes(2);
  });

  it("clears the pending in-flight follow-up on unmount", async () => {
    const unsubscribe = vi.fn();
    const subscribeToActivity = vi.fn((_cb: () => void) => unsubscribe);
    const firstLoad = deferredLoad([]);
    const loadTips = vi
      .fn()
      .mockReturnValueOnce(firstLoad.promise)
      .mockReturnValue(loaded([makeTip()]));
    const api: AgentCoachingApi = {
      loadTips,
      recordFeedback: vi.fn(() => Promise.resolve()),
      subscribeToActivity,
    };

    const { unmount } = render(<AgentCoachingTips api={api} />);
    await waitFor(() => expect(loadTips).toHaveBeenCalledTimes(1));

    subscribeToActivity.mock.calls[0][0]();
    unmount();
    expect(unsubscribe).toHaveBeenCalledTimes(1);

    firstLoad.resolve([]);
    await Promise.resolve();
    await Promise.resolve();
    expect(loadTips).toHaveBeenCalledTimes(1);
  });

  it("tears down and re-subscribes cleanly on remount", async () => {
    const firstUnsub = vi.fn();
    const secondUnsub = vi.fn();
    const subscribeToActivity = vi
      .fn()
      .mockReturnValueOnce(firstUnsub)
      .mockReturnValueOnce(secondUnsub);
    const api: AgentCoachingApi = {
      loadTips: vi.fn(() => loaded([])),
      recordFeedback: vi.fn(() => Promise.resolve()),
      subscribeToActivity,
    };

    const { unmount } = render(<AgentCoachingTips api={api} />);
    await screen.findByText(NO_TIPS_PATTERN);
    unmount();
    expect(firstUnsub).toHaveBeenCalledTimes(1);

    render(<AgentCoachingTips api={api} />);
    await screen.findByText(NO_TIPS_PATTERN);
    expect(subscribeToActivity).toHaveBeenCalledTimes(2);
    expect(secondUnsub).not.toHaveBeenCalled();
  });
});

function loaded(
  tips: AgentCoachingTip[],
  activePack: CoachingPackInfo | null = null,
  groundedMetrics: AgentCoachingGroundedMetrics | null = null
) {
  return Promise.resolve({ activePack, groundedMetrics, tips });
}

function deferredLoad(initialTips: AgentCoachingTip[]) {
  let resolveInner!: (value: Awaited<ReturnType<typeof loaded>>) => void;
  const promise = new Promise<Awaited<ReturnType<typeof loaded>>>((resolve) => {
    resolveInner = resolve;
  });
  return {
    promise,
    resolve: (tips: AgentCoachingTip[] = initialTips) =>
      resolveInner({ activePack: null, groundedMetrics: null, tips }),
  };
}

function applyAction() {
  return {
    id: "apply-command-wrapper",
    label: "Apply skill",
    mode: "confirm_then_apply" as const,
    result: "Writes the approved skill after confirmation.",
    safety: "moderate" as const,
  };
}

function makeTip(overrides: Partial<AgentCoachingTip> = {}): AgentCoachingTip {
  return {
    actions: [
      {
        id: "inspect-command-cluster",
        label: "Inspect cluster",
        mode: "read_only",
        result: "Shows repeated commands.",
        safety: "safe",
      },
      {
        id: "draft-command-wrapper",
        label: "Draft skill",
        mode: "draft",
        result: "Drafts a reusable skill.",
        safety: "safe",
      },
    ],
    body: "These shell calls were often repeated.",
    category: "token_efficiency",
    detail: {
      autoApply: "Draft only until confirmed.",
      candidateFromThisDryRun: {
        estimatedTokenSavingsPercent: 70,
        moveThis:
          "Move repeated nightly-review-worktree-preflight probes into a skill.",
        observedCalls: 12,
        outputContract: ["branch", "checks"],
        pattern: "nightly-review-worktree-preflight",
        representativeCommands: [],
        suggestedWrapper: "Create nightly-review-worktree-preflight-skill.",
      },
      howToAct: ["Inspect the cluster", "Draft a skill"],
      whatThisMeans: "Promote repeated shell probes.",
      whyThisRecommendation:
        "nightly-review-worktree-preflight appeared 12 times.",
    },
    evidence: ["12 repeated shell probes"],
    experiment: "Draft the skill.",
    id: "shell-probe-reusable-skill",
    title: "Move repeated shell probes into a reusable skill",
    whyItMatters: "It saves tokens.",
    ...overrides,
  };
}

describe("AgentCoachingTips — Electron IPC wrapper never reaches the user", () => {
  it("cleans a wrapped install rejection before prefixing it", async () => {
    const installArtifact = vi.fn(() =>
      Promise.reject(ipcWrappedError("harness offline"))
    );
    const api: AgentCoachingApi = {
      installArtifact,
      loadTips: vi.fn(() => loaded([makeTip({ actions: [applyAction()] })])),
      recordFeedback: vi.fn(() => Promise.resolve()),
    };

    render(<AgentCoachingTips api={api} />);
    await screen.findByText("Move repeated shell probes into a reusable skill");
    fireEvent.click(screen.getByRole("button", { name: "Details" }));
    fireEvent.click(await screen.findByRole("button", { name: "Apply skill" }));
    await screen.findByText("Drafted artifact");

    fireEvent.click(
      await screen.findByRole("button", { name: "Install (Apply skill)" })
    );

    const message = await screen.findByText("Install failed: harness offline");
    expect(message.textContent).not.toContain(LEAKY_IPC_CHANNEL);
    expect(message.textContent).not.toContain(IPC_WRAPPER_PHRASE);
  });

  it("still reports the generic failure when the wrapper carries no reason", async () => {
    const installArtifact = vi.fn(() =>
      Promise.reject(
        new Error(`Error invoking remote method '${LEAKY_IPC_CHANNEL}': `)
      )
    );
    const api: AgentCoachingApi = {
      installArtifact,
      loadTips: vi.fn(() => loaded([makeTip({ actions: [applyAction()] })])),
      recordFeedback: vi.fn(() => Promise.resolve()),
    };

    render(<AgentCoachingTips api={api} />);
    await screen.findByText("Move repeated shell probes into a reusable skill");
    fireEvent.click(screen.getByRole("button", { name: "Details" }));
    fireEvent.click(await screen.findByRole("button", { name: "Apply skill" }));
    await screen.findByText("Drafted artifact");

    fireEvent.click(
      await screen.findByRole("button", { name: "Install (Apply skill)" })
    );

    await screen.findByText("Install failed.");
    expect(screen.queryByText(new RegExp(LEAKY_IPC_CHANNEL))).toBeNull();
  });
});
