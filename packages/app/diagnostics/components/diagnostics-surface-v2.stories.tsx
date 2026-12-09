import { EmptyState } from "@repo/design-system/components/ui/empty-state";
import { FileTextIcon } from "lucide-react";
import { expect, userEvent, within } from "storybook/test";
import type { DiagnosticsPayload } from "../lib/diagnostics-payload";
import { DiagnosticsSectionId } from "../lib/diagnostics-sections";
import {
  type DiagnosticsSource,
  DiagnosticsTransportStatus,
} from "../lib/diagnostics-source";
import {
  DIAGNOSTICS_SURFACE_DESCRIPTION,
  DiagnosticsSurfaceV2,
} from "./diagnostics-surface-v2";

const meta = {
  component: DiagnosticsSurfaceV2,
  tags: ["deprecated", "autodocs"],
  title: "Composites v1.0/Diagnostics/Diagnostics Surface V2",
};

export default meta;

const AXIS_LABELS = {
  autonomy_band: "Autonomy",
  closedloop_user: "ClosedLoop user",
  harness: "Harness",
  length_band: "Session length",
};

const HEALTHY_PAYLOAD: DiagnosticsPayload = {
  backfill: {
    artifactLinks: {
      lastScannedAt: "2026-09-11T08:12:00.000Z",
      totalScanned: 1284,
    },
    prBackfill: { lastScannedAt: null, totalScanned: 0 },
  },
  linkStats: [
    { count: 412, method: "branch-name", relation: "implements" },
    { count: 97, method: "pr-body", relation: "implements" },
    { count: 12, method: "commit-trailer", relation: "references" },
  ],
  linkTotals: { linkedArtifacts: 310, linkedSessions: 268, totalLinks: 521 },
  repos: [
    {
      defaultBranch: "main",
      gitDir: "/Users/example/Web/closedloop-ai/.git",
      id: "repo-1",
      lastSeenAt: "2026-09-11T09:02:11.000Z",
      remoteUrl: "git@github.com:acme/closedloop-ai.git",
      repoFullName: "acme/closedloop-ai",
      worktreeCount: 4,
    },
    {
      defaultBranch: null,
      gitDir: "/Users/example/scratch/spike/.git",
      id: "repo-2",
      lastSeenAt: "2026-09-04T17:45:00.000Z",
      remoteUrl: null,
      repoFullName: null,
      worktreeCount: 1,
    },
  ],
};

function source(overrides: Partial<DiagnosticsSource> = {}): DiagnosticsSource {
  return {
    autoRefresh: { enabled: true, toggle: () => undefined },
    availableSections: [],
    errorMessage: null,
    onSectionChange: () => undefined,
    payload: HEALTHY_PAYLOAD,
    refresh: { busy: false, run: () => undefined },
    settledSections: [DiagnosticsSectionId.Withheld],
    status: DiagnosticsTransportStatus.Ready,
    unservableReason: null,
    ...overrides,
  };
}

function withoutLinkTotals(payload: DiagnosticsPayload): DiagnosticsPayload {
  const skewed = { ...payload };
  Reflect.deleteProperty(skewed, "linkTotals");
  return skewed;
}

function LogsStandIn() {
  return (
    <div className="rounded border border-dashed p-6 text-[var(--muted-foreground)] text-sm">
      The host's log reader renders here.
    </div>
  );
}

function story(overrides: Partial<DiagnosticsSource> = {}) {
  return {
    render: () => (
      <DiagnosticsSurfaceV2
        coverageAxisLabels={AXIS_LABELS}
        description={DIAGNOSTICS_SURFACE_DESCRIPTION}
        logs={<LogsStandIn />}
        source={source(overrides)}
        title="Diagnostics"
      />
    ),
  };
}

export const Ready = story();

export const Loading = story({
  payload: null,
  refresh: { busy: true, run: () => undefined },
  status: DiagnosticsTransportStatus.Loading,
});

export const ProbeFailed = story({
  errorMessage: "Diagnostics store is locked by another process",
  payload: null,
  status: DiagnosticsTransportStatus.Unavailable,
});

export const ProbeFailedOverLastReading = story({
  errorMessage: "Diagnostics store is locked by another process",
  status: DiagnosticsTransportStatus.Unavailable,
});

export const MalformedSection = {
  ...story({ payload: withoutLinkTotals(HEALTHY_PAYLOAD) }),
  play: async ({ canvasElement }: { canvasElement: HTMLElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("tab", { name: "Links" }));
    await expect(canvas.getByText("Links could not be read")).toBeVisible();
  },
};

export const AllSectionsOffered = {
  ...story({
    availableSections: [
      DiagnosticsSectionId.Withheld,
      DiagnosticsSectionId.Coverage,
    ],
    settledSections: [
      DiagnosticsSectionId.Withheld,
      DiagnosticsSectionId.Coverage,
    ],
  }),
  parameters: { viewport: { defaultViewport: "mobile1" } },
};

export const OptionalReadPending = {
  ...story({
    availableSections: [DiagnosticsSectionId.Coverage],
    settledSections: [DiagnosticsSectionId.Withheld],
  }),
  play: async ({ canvasElement }: { canvasElement: HTMLElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("tab", { name: "Coverage" }));
    await expect(canvas.queryByText("Coverage unavailable")).toBeNull();
  },
};

export const WithoutHostLocalRuntime = {
  render: () => (
    <DiagnosticsSurfaceV2
      coverageAxisLabels={AXIS_LABELS}
      description={DIAGNOSTICS_SURFACE_DESCRIPTION}
      logs={null}
      source={source({ autoRefresh: null })}
      title="Diagnostics"
    />
  ),
};

export const HostCannotServe = {
  play: async ({ canvasElement }: { canvasElement: HTMLElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.queryByRole("button", { name: "Refresh" })).toBeNull();
    await expect(canvas.getByText("Repos is not collected here")).toBeVisible();
    await userEvent.click(canvas.getByRole("tab", { name: "Coverage" }));
    await expect(
      canvas.getByText("Coverage is not collected here")
    ).toBeVisible();
    await userEvent.click(canvas.getByRole("tab", { name: "Gateway Logs" }));
    await expect(
      canvas.getByText("Gateway logs stay on your machine")
    ).toBeVisible();
  },
  render: () => (
    <DiagnosticsSurfaceV2
      coverageAxisLabels={AXIS_LABELS}
      description="What the desktop app collects about the machine that runs your agents."
      logs={
        <EmptyState
          description="The gateway writes them to disk on the machine that runs your agents. Nothing reaches this browser."
          icon={FileTextIcon}
          size="compact"
          title="Gateway logs stay on your machine"
        />
      }
      source={source({
        autoRefresh: null,
        availableSections: [
          DiagnosticsSectionId.Withheld,
          DiagnosticsSectionId.Coverage,
        ],
        errorMessage:
          "Diagnostics are collected by the desktop app on the machine that runs your agents. This browser has no record of them.",
        payload: null,
        status: DiagnosticsTransportStatus.Unavailable,
        unservableReason: "Only the desktop app on that machine has it.",
      })}
      title="Diagnostics"
    />
  ),
};
