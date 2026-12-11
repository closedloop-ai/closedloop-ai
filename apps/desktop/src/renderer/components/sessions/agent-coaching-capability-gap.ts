import {
  type AgentCoachingCandidate,
  capabilityGapImpactScore,
  type FeedbackFollowUp,
  tipFollowUp,
  toCandidate,
} from "./agent-coaching-scoring";
import type {
  AgentCoachingGroundedMetrics,
  AgentCoachingInput,
  AgentCoachingTip,
} from "./agent-coaching-types";

const CAPABILITY_GAP_CATEGORY = "capability_gap" as const;

type CapabilityGap = {
  id: string;
  title: string;
  capability: string;
  detect: (
    metrics: AgentCoachingGroundedMetrics
  ) => { shortfall: number; volume: number; evidence: string } | null;
  body: (evidence: string) => string;
  whyItMatters: string;
  experiment: string;
  howToAct: string[];
  actionLabel: string;
  actionResult: string;
  whatThisMeans: string;
};

const PLAN_MODE_MIN_SESSIONS = 5;
const PLAN_MODE_HEALTHY_RATIO = 0.25;
const RTK_MIN_SHELL_COMMANDS = 5;
const RTK_HEALTHY_UNWRAPPED_RATIO = 0.3;
const SKILLS_MIN_REPEATED_FAMILIES = 2;
const SKILLS_GAP_ID = "capability-gap-skills";

const CAPABILITY_GAPS: CapabilityGap[] = [
  {
    id: "capability-gap-plan-mode",
    title: "Try plan mode before you start building",
    capability: "plan mode",
    detect: (metrics) => {
      if (metrics.planModeRatio == null) {
        return null;
      }
      if (metrics.sessionsAnalyzed < PLAN_MODE_MIN_SESSIONS) {
        return null;
      }
      if (metrics.planModeRatio >= PLAN_MODE_HEALTHY_RATIO) {
        return null;
      }
      const shortfall =
        (PLAN_MODE_HEALTHY_RATIO - metrics.planModeRatio) /
        PLAN_MODE_HEALTHY_RATIO;
      const volume = metrics.sessionsAnalyzed / 40;
      return {
        shortfall,
        volume,
        evidence: `Plan mode showed up in ${Math.round(metrics.planModeRatio * 100)}% of your sessions.`,
      };
    },
    body: () =>
      "On multi-step tasks, let the agent draft and confirm a plan before it edits, so it converges on the right approach instead of course-correcting mid-build.",
    whyItMatters:
      "Plan mode front-loads alignment on hard tasks, cutting the mid-session rework that a build-first approach invites.",
    experiment:
      "On the next multi-step task, start in plan mode and compare how much rework the session needs against your recent average.",
    howToAct: [
      "Open the next non-trivial task in plan mode.",
      "Confirm the plan before allowing edits.",
      "Compare rework against a build-first session.",
    ],
    actionLabel: "Draft plan-mode habit",
    actionResult:
      "Drafts a plan-mode-first prompt to reach for on the next multi-step task.",
    whatThisMeans: "You are not using plan mode yet.",
  },
  {
    id: "capability-gap-rtk-routing",
    title: "Route shell commands through rtk",
    capability: "rtk shell routing",
    detect: (metrics) => {
      if (metrics.unwrappedShellCommandRatio == null) {
        return null;
      }
      if (metrics.shellCommandsSampled < RTK_MIN_SHELL_COMMANDS) {
        return null;
      }
      if (metrics.unwrappedShellCommandRatio <= RTK_HEALTHY_UNWRAPPED_RATIO) {
        return null;
      }
      const shortfall =
        (metrics.unwrappedShellCommandRatio - RTK_HEALTHY_UNWRAPPED_RATIO) /
        (1 - RTK_HEALTHY_UNWRAPPED_RATIO);
      const volume = metrics.shellCommandsSampled / 40;
      return {
        shortfall,
        volume,
        evidence: `${Math.round(metrics.unwrappedShellCommandRatio * 100)}% of your shell commands are not routed through rtk.`,
      };
    },
    body: (evidence) =>
      `rtk is our token-saving CLI proxy that rewrites routine shell output. ${evidence} Routing shell through rtk trims the token cost of that output, which compounds over a busy session corpus.`,
    whyItMatters:
      "rtk cuts the token cost of common dev commands; unrouted shell pays full price on output you rarely need verbatim.",
    experiment:
      "Route the next batch of routine commands through rtk and compare token spend against an unrouted baseline.",
    howToAct: [
      "Install the rtk hook in your Claude Code settings so shell rewrites happen automatically.",
      "Verify common commands (git, ls, grep) proxy through rtk.",
      "Compare token spend against your recent baseline.",
    ],
    actionLabel: "Draft rtk setup",
    actionResult: "Drafts the rtk routing setup steps for your shell hook.",
    whatThisMeans: "You are not routing shell commands through rtk yet.",
  },
  {
    id: SKILLS_GAP_ID,
    title: "Promote repeated patterns into skills",
    capability: "skills",
    detect: (metrics) => {
      if (
        metrics.repeatedCommandFamilies.length < SKILLS_MIN_REPEATED_FAMILIES
      ) {
        return null;
      }
      if (metrics.totalSkillInvocations == null) {
        return null;
      }
      if (metrics.totalSkillInvocations > 0) {
        return null;
      }
      const shortfall = 1;
      const volume = metrics.repeatedCommandFamilies.length / 5;
      return {
        shortfall,
        volume,
        evidence: `You have ${metrics.repeatedCommandFamilies.length} repeated command families and no skills in use.`,
      };
    },
    body: (evidence) =>
      `${evidence} Promoting a recurring pattern into a skill turns an ad-hoc sequence into a one-shot, durable primitive.`,
    whyItMatters:
      "Skills capture a proven sequence once so it runs deterministically thereafter, saving both tokens and the time to re-derive it.",
    experiment:
      "Promote your most-repeated pattern into a skill and measure the time and tokens it saves on the next run.",
    howToAct: [
      "Pick your most-repeated command family.",
      "Capture its steps and output contract as a skill.",
      "Invoke the skill instead of re-typing the sequence.",
    ],
    actionLabel: "Draft skill starter",
    actionResult:
      "Drafts a skill-authoring starter from these steps to fill in for your most-repeated pattern.",
    whatThisMeans: "You have repeated patterns but no skills capturing them.",
  },
];

export function buildCapabilityGapCandidates(
  input: AgentCoachingInput,
  metrics: AgentCoachingGroundedMetrics,
  options: BuildCapabilityGapOptions = {}
): AgentCoachingCandidate[] {
  const candidates: AgentCoachingCandidate[] = [];
  for (const gap of CAPABILITY_GAPS) {
    if (gap.id === SKILLS_GAP_ID && options.reuseTipActive) {
      continue;
    }
    const detected = gap.detect(metrics);
    if (!detected) {
      continue;
    }
    const score = capabilityGapImpactScore(detected.shortfall, detected.volume);
    if (score <= 0) {
      continue;
    }
    candidates.push(buildGapCandidate(gap, detected.evidence, score, input));
  }
  return candidates;
}

function buildGapCandidate(
  gap: CapabilityGap,
  evidence: string,
  score: number,
  input: AgentCoachingInput
): AgentCoachingCandidate {
  const followUp: FeedbackFollowUp = tipFollowUp(
    gap.id,
    input.feedback,
    input.generatedAt
  );
  const tip: AgentCoachingTip = {
    id: gap.id,
    title: gap.title,
    category: CAPABILITY_GAP_CATEGORY,
    body: `${followUp.prefix}${gap.body(evidence)}`,
    whyItMatters: gap.whyItMatters,
    evidence: [evidence],
    experiment: gap.experiment,
    detail: {
      whatThisMeans: gap.whatThisMeans,
      howToAct: gap.howToAct,
      whyThisRecommendation: `${followUp.why}This is grounded in your real usage, not a static checklist, so adopting ${gap.capability} is a lever with concrete room to improve.`,
      autoApply: `Desktop can draft the ${gap.capability} setup. It should not change your configuration on its own.`,
    },
    actions: [
      {
        id: `${gap.id}-draft`,
        label: gap.actionLabel,
        mode: "draft",
        safety: "safe",
        result: gap.actionResult,
      },
    ],
  };
  return toCandidate(tip, "capability_gap", score, input);
}

type BuildCapabilityGapOptions = {
  reuseTipActive?: boolean;
};
