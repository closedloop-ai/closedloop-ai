import type {
  AnalyticsData,
  EventWithSession,
  WorkflowQueryData,
} from "../../../shared/agent-db-contract";
import type { CoachingPackInfo } from "../../../shared/coaching-pack-contract";
import type { DesktopApi } from "../../types/desktop-api";

export type { CoachingPackInfo } from "../../../shared/coaching-pack-contract";

export const AGENT_COACHING_DAILY_TIP_LIMIT = 5;

export const COACHING_NUMBER_LOCALE = "en-US";

export type AgentCoachingActionMode =
  | "read_only"
  | "draft"
  | "confirm_then_apply";

export type AgentCoachingApplyKind = "create-new-file" | "edit-existing";

export type AgentCoachingAction = {
  id: string;
  label: string;
  mode: AgentCoachingActionMode;
  safety: "safe" | "moderate";
  result: string;
  kind?: AgentCoachingApplyKind;
};

export function resolveApplyKind(
  action: AgentCoachingAction
): AgentCoachingApplyKind {
  return action.kind ?? "create-new-file";
}

export type AgentCoachingTipCategory =
  | "context_management"
  | "speed_of_delivery"
  | "accuracy"
  | "opportunity_analysis"
  | "token_efficiency"
  | "resilience"
  | "wall_time"
  | "cost"
  | "capability_gap";

export type AgentCoachingTip = {
  id: string;
  title: string;
  category: AgentCoachingTipCategory;
  body: string;
  whyItMatters: string;
  evidence: string[];
  experiment: string;
  proposedArtifact?: string;
  detail: {
    whatThisMeans: string;
    howToAct: string[];
    whyThisRecommendation: string;
    candidateFromThisDryRun?: {
      pattern: string;
      observedCalls: number;
      estimatedTokenSavingsPercent: number;
      moveThis: string;
      suggestedWrapper: string;
      outputContract: string[];
      representativeCommands: string[];
    };
    autoApply: string;
  };
  actions: AgentCoachingAction[];
};

export type AgentCoachingFeedbackEvent = {
  tipId: string;
  category: AgentCoachingTipCategory;
  action: "dismissed" | "details_opened" | "action_clicked";
  actionId?: string;
  createdAt: string;
};

export type AgentCoachingInput = {
  generatedAt: Date;
  analytics: AnalyticsData | null;
  workflow: WorkflowQueryData | null;
  recentEvents: EventWithSession[];
  skills: Array<{ invocationCount: number }>;
  skillsUnavailable?: boolean;
  feedback: AgentCoachingFeedbackEvent[];
};

export type AgentCoachingLoadResult = {
  tips: AgentCoachingTip[];
  activePack: CoachingPackInfo | null;
  groundedMetrics: AgentCoachingGroundedMetrics | null;
};

export type AgentCoachingApi = {
  loadTips: (lookbackDays?: number | null) => Promise<AgentCoachingLoadResult>;
  recordFeedback: (event: AgentCoachingFeedbackEvent) => Promise<void>;
  installArtifact?: (
    draft: string,
    harness?: string,
    kind?: AgentCoachingApplyKind
  ) => Promise<string>;
  loadActivePack?: () => Promise<CoachingPackInfo | null>;
  subscribeToActivity?: (onChange: () => void) => () => void;
};

export type AgentCoachingGroundedMetrics = {
  lookbackDays: number;
  sessionsAnalyzed: number;
  eventsAnalyzed: number;
  eventsAnalyzedIsAllTime: boolean;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalTokens: number;
  estimatedCostUsd: number | null;
  avgSessionDurationSec: number | null;
  unwrappedShellCommandRatio: number | null;
  shellCommandsSampled: number;
  repeatedCommandFamilies: Array<{
    family: string;
    count: number;
    avgCommandChars: number;
  }>;
  totalSkillInvocations: number | null;
  peakFrustration: PeakFrustrationSignal | null;

  modelMix: Array<{
    model: string;
    tokens: number;
    share: number;
    sessions: number;
  }> | null;
  planModeRatio: number | null;
  topPrompts: {
    prompts: Array<{ text: string; count: number }>;
    avgPromptChars: number;
  } | null;
  sessionCadence: {
    byHour: number[];
    byWeekday: number[];
    nightOwlRatio: number;
    label: string;
  } | null;
};

export type PeakFrustrationSignal = {
  score: number;
  nearbyErrorCount: number;
  excerpt: string;
  sessionName: string | null;
};

export type AgentCoachingLlmRequest = {
  maxTips: number;
  generationMode: "non_deterministic_high_reasoning";
  reasoningEffort: "high";
  temperature: number;
  bestPracticeSignals: string[];
  groundedMetrics: AgentCoachingGroundedMetrics;
  localEvidence: {
    analytics: AgentCoachingInput["analytics"];
    workflow: AgentCoachingInput["workflow"];
    recentEvents: AgentCoachingInput["recentEvents"];
    skills: AgentCoachingInput["skills"];
  };
  priorFeedback: AgentCoachingFeedbackEvent[];
  excludeTipIds: string[];
  seedTips: AgentCoachingTip[];
  allowedCategories: AgentCoachingTipCategory[];
  categoryLeverContract: [AgentCoachingTipCategory, string][];
};

export type AgentCoachingLlmProvider = (
  request: AgentCoachingLlmRequest
) => Promise<AgentCoachingTip[]>;

export type AgentCoachingDesktopApi = Pick<
  DesktopApi,
  "agentSessionsApi" | "generateCoachingTips" | "installCoachingArtifact"
> & {
  db: Pick<
    DesktopApi["db"],
    "getAnalytics" | "getWorkflowData" | "getEventFeed" | "getAllSkills"
  >;
  getCoachingPack?: () => Promise<CoachingPackInfo | null>;
  onDbChanged?: DesktopApi["onDbChanged"];
};
