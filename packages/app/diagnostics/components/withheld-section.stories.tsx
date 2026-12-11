import type { DiagnosticsWithheldRow } from "../lib/diagnostics-payload";
import { WithheldSection } from "./withheld-section";

const meta = {
  title: "Composites v1.0/Diagnostics/Withheld Section",
  tags: ["deprecated"],
  component: WithheldSection,
};

export default meta;

const SCANS = [
  {
    sourcePath: "/Users/example/.local/share/opencode/opencode.db",
    observedAt: "2026-08-06T09:14:02.000Z",
  },
];

const SHORT_REASON =
  "Invalid token count for opencode.session.input: expected a safe non-negative integer";

const LONG_REASON =
  'Invalid token count for opencode.session.cache_read: expected a safe non-negative integer, got string "1,204,553 (recovered from partial write at 2026-08-04T11:22:31Z)"';

function row(overrides: Partial<DiagnosticsWithheldRow> = {}) {
  return {
    rootRawId: "ses_7f3c9a1e2b",
    sourcePath: "/Users/example/.local/share/opencode/opencode.db",
    withheldCount: 2,
    reason: SHORT_REASON,
    withheldTokens: 4321,
    withheldCacheTokens: 51_884,
    earliestChildStartedAt: "2026-08-01T00:00:00.000Z",
    latestChildEndedAt: "2026-08-01T05:00:00.000Z",
    windowPartial: false,
    observedAt: "2026-08-06T09:14:02.000Z",
    ...overrides,
  };
}

export const Complete = {
  args: { scans: SCANS, withheld: [] },
};

export const OneWithheldSubtree = {
  args: { scans: SCANS, withheld: [row()] },
};

export const SeveralWithheldSubtrees = {
  args: {
    scans: SCANS,
    withheld: [
      row(),
      row({
        rootRawId: "ses_0a11bc9d4f",
        sourcePath: "/Users/example/work/scratch/opencode.db",
        withheldCount: 7,
        withheldTokens: 918_402,
        reason: LONG_REASON,
        latestChildEndedAt: null,
      }),
      row({
        rootRawId: "ses_ee20d7c115",
        withheldCount: 1,
        withheldTokens: 88,
        withheldCacheTokens: 0,
        earliestChildStartedAt: null,
        latestChildEndedAt: null,
        windowPartial: true,
      }),
    ],
  },
};

export const PartialWindow = {
  args: {
    scans: SCANS,
    withheld: [
      row({
        withheldCount: 4,
        latestChildEndedAt: null,
        windowPartial: true,
      }),
    ],
  },
};

export const TokenTotalUnavailable = {
  args: {
    scans: SCANS,
    withheld: [
      row({ withheldTokens: null, withheldCacheTokens: null }),
      row({ rootRawId: "ses_0a11bc9d4f", withheldCount: 3 }),
    ],
  },
};

export const Unavailable = {
  args: { scans: SCANS, withheld: undefined },
};

export const NotYetScanned = {
  args: { scans: [], withheld: [] },
};
