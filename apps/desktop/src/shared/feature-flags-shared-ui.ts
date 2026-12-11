import { AGENTS_CARD_ATTRIBUTE_LABELS_FLAG_KEY } from "@repo/api/src/types/agents-card-attribute-labels-flag";
import { AGENTS_NAV_FLAG_KEY } from "@repo/api/src/types/agents-nav-flag";
import { BRANCH_DETAIL_METRIC_HONESTY_FLAG_KEY } from "@repo/api/src/types/branch-detail-metric-honesty-flag";
import { BRANCH_TIMELINE_COST_FALLBACK_MARKER_FLAG_KEY } from "@repo/api/src/types/branch-timeline-cost-fallback-marker-flag";
import { BRANCHES_COHORT_TRANSPARENCY_FLAG_KEY } from "@repo/api/src/types/branches-cohort-transparency-flag";
import { SESSION_METRIC_POPULATION_DISCLOSURE_FLAG_KEY } from "@repo/api/src/types/session-metric-population-disclosure-flag";
import { SESSION_TRACE_EVIDENCE_DISCLOSURE_FLAG_KEY } from "@repo/api/src/types/session-trace-evidence-disclosure-flag";
export const DESKTOP_SESSION_TIMELINE_SYNTHESIZED_COST_FEATURE_FLAG_KEY =
  "session-timeline-synthesized-cost";
export const SHARED_UI_FEATURE_FLAGS = [
  {
    key: BRANCHES_COHORT_TRANSPARENCY_FLAG_KEY,
    default: false,
    label: "Branches cohort transparency",
    description:
      "Shows when a finite Branches range is updating or failed to update while retaining the existing range state. Last active availability remains represented in the metric cards and rows.",
    category: "Labs" as const,
  },
  {
    key: SESSION_METRIC_POPULATION_DISCLOSURE_FLAG_KEY,
    default: false,
    label: "Session Metric Population Disclosure",
    description:
      "On session detail, the Turns, Tokens, and Cost rows each say which population they count — Turns counts parent turns, while Tokens and Cost cover every round-trip including delegated subagent work. Wording only: no figure is removed and no row moves.",
    category: "Labs" as const,
  },
  {
    key: BRANCH_TIMELINE_COST_FALLBACK_MARKER_FLAG_KEY,
    default: false,
    label: "Branch Timeline Fallback Cost Marker",
    description:
      "On a Branch's PR timeline, marks the headline cost as incomplete whenever it is the rendered subtotal rather than the branch's own total — including when the branch has no total of its own — and reads the cost, LOC/$, and duration as Unavailable when the trace evidence behind them never arrived or when loaded Sessions lack cost evidence, instead of showing a figure nothing backs.",
    category: "Labs" as const,
  },
  {
    key: DESKTOP_SESSION_TIMELINE_SYNTHESIZED_COST_FEATURE_FLAG_KEY,
    default: false,
    label: "Session Timeline unmeasured-cost disclosure",
    description:
      "Stops the Session Timeline showing dollar amounts it never measured. When a session has no recorded per-bucket cost, the bars are reconstructed from the transcript — this hides the invented figures, keeps the bars as a picture of relative activity, and says so beneath the strip.",
    category: "Labs" as const,
  },
  {
    key: SESSION_TRACE_EVIDENCE_DISCLOSURE_FLAG_KEY,
    default: false,
    label: "Session Trace evidence disclosure",
    description:
      "On session detail, says where the Session Trace count came from when the session's main transcript is permanently unavailable — the upload was refused or gave up, not merely still in flight. The count describes the synced activity we stored, not the transcript panel below it, so this names the two apart instead of leaving one heading over both. A device on the metadata sync tier never uploads a transcript at all; those sessions are covered by the separate transcript kept-local notice (ISS-7516), not here.",
    category: "Labs" as const,
  },
  {
    key: AGENTS_CARD_ATTRIBUTE_LABELS_FLAG_KEY,
    default: false,
    label: "Agents card attribute labels",
    description:
      "In a narrow window each Agents card writes a small label above the type and the LOC/$ figure under the component name, so you can tell what those two values are without a table header to read them against.",
    category: "Labs" as const,
    dependsOn: AGENTS_NAV_FLAG_KEY,
  },
  {
    key: BRANCH_DETAIL_METRIC_HONESTY_FLAG_KEY,
    default: false,
    label: "Branch detail outcome presentation",
    description:
      "On a Branch's detail screen, names the outcome measurement once — as Cycle Time on the headline card — instead of repeating it as a second heading over the waterfall below, and stops that heading claiming a merged-outcome measurement on a branch that never merged. A pull-request-cycle card with no pull request selected says that is the reason rather than reporting an evidence outage, and durations scale through hours and days, so fifty-three hours reads 2d 5h instead of 3180m 0s. Leaves LOC per $ alone, which is measured over the Branch lifetime and does not depend on the selected pull request.",
    category: "Labs" as const,
  },
] as const;
