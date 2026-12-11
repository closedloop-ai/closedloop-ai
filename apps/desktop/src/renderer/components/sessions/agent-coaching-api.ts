import { parseGeneratedTips } from "./agent-coaching-generate-parse";
import {
  buildAgentCoachingLlmRequest,
  renderAgentCoachingPrompt,
} from "./agent-coaching-llm";
import {
  hasSubstantiveCoachingActivity,
  summarizeLookback,
} from "./agent-coaching-lookback";
import {
  buildAgentCoachingTips,
  excludedCoachingTipIds,
  filterGeneratedTipsByWarrantedLevers,
  warrantedLeversForInput,
} from "./agent-coaching-model";
import { dedupeGeneratedTipsByLever } from "./agent-coaching-scoring";
import {
  appendAgentCoachingFeedback,
  loadAgentCoachingFeedback,
} from "./agent-coaching-storage";
import {
  AGENT_COACHING_DAILY_TIP_LIMIT,
  type AgentCoachingApi,
  type AgentCoachingDesktopApi,
  type AgentCoachingFeedbackEvent,
  type AgentCoachingInput,
  type AgentCoachingLlmProvider,
  type AgentCoachingTip,
  type CoachingPackInfo,
} from "./agent-coaching-types";

type CreateAgentCoachingApiOptions = {
  generateTips?: AgentCoachingLlmProvider;
};

const MAX_GENERATION_ROUNDS = 3;

async function collectGeneratedTips(
  generateTips: AgentCoachingLlmProvider,
  input: AgentCoachingInput,
  seedTips: AgentCoachingTip[],
  bestPracticeSignals: string[] | undefined,
  lookbackDays: number | null | undefined
): Promise<AgentCoachingTip[]> {
  if (!hasSubstantiveCoachingActivity(input)) {
    return [];
  }
  const excludedTipIds = excludedCoachingTipIds(
    input.feedback,
    input.generatedAt
  );
  const warrantedLevers = warrantedLeversForInput(input);
  if (warrantedLevers.size === 0) {
    return [];
  }
  const collected: AgentCoachingTip[] = [];
  const seen = new Set<string>();
  for (let round = 0; round < MAX_GENERATION_ROUNDS; round++) {
    if (collected.length >= AGENT_COACHING_DAILY_TIP_LIMIT) {
      break;
    }
    let batch: AgentCoachingTip[];
    try {
      batch = await generateTips(
        buildAgentCoachingLlmRequest(
          input,
          seedTips,
          bestPracticeSignals,
          lookbackDays,
          warrantedLevers
        )
      );
    } catch {
      break;
    }
    const grounded = filterGeneratedTipsByWarrantedLevers(
      batch,
      warrantedLevers
    );
    const before = collected.length;
    for (const tip of grounded) {
      if (!(seen.has(tip.id) || excludedTipIds.has(tip.id))) {
        seen.add(tip.id);
        collected.push(tip);
      }
    }
    if (collected.length === before) {
      break;
    }
  }
  return collected;
}

export function createAgentCoachingApi(
  desktopApi: AgentCoachingDesktopApi,
  storage: Storage = window.localStorage,
  options: CreateAgentCoachingApiOptions = {}
): AgentCoachingApi {
  const generateTips: AgentCoachingLlmProvider =
    options.generateTips ??
    (async (request) => {
      const result = await desktopApi.generateCoachingTips(
        renderAgentCoachingPrompt(request)
      );
      if (!result.ok) {
        return [];
      }
      return parseGeneratedTips(result.output);
    });
  const loadActivePack = (): Promise<CoachingPackInfo | null> =>
    desktopApi.getCoachingPack?.().catch(() => null) ?? Promise.resolve(null);
  const onDbChanged = desktopApi.onDbChanged;
  const subscribeToActivity: AgentCoachingApi["subscribeToActivity"] =
    onDbChanged ? (onChange) => onDbChanged(() => onChange()) : undefined;
  return {
    loadActivePack,
    subscribeToActivity,
    loadTips: async (lookbackDays?: number | null) => {
      let skillsUnavailable = false;
      const [analytics, workflow, recentEvents, skills, activePack] =
        await Promise.all([
          desktopApi.db.getAnalytics(lookbackDays).catch(() => null),
          desktopApi.db.getWorkflowData().catch(() => null),
          desktopApi.db.getEventFeed().catch(() => []),
          desktopApi.db.getAllSkills().catch(() => {
            skillsUnavailable = true;
            return [];
          }),
          loadActivePack(),
        ]);
      const input = {
        analytics,
        feedback: loadAgentCoachingFeedback(storage),
        generatedAt: new Date(),
        recentEvents,
        skills,
        skillsUnavailable,
        workflow,
      };
      const seedTips = buildAgentCoachingTips(input);
      const collected = await collectGeneratedTips(
        generateTips,
        input,
        seedTips,
        activePack?.signals,
        lookbackDays
      );
      const tips =
        collected.length > 0
          ? dedupeGeneratedTipsByLever(
              collected,
              AGENT_COACHING_DAILY_TIP_LIMIT
            )
          : seedTips;
      return {
        tips,
        activePack,
        groundedMetrics: summarizeLookback(input, lookbackDays),
      };
    },
    recordFeedback: (event: AgentCoachingFeedbackEvent) => {
      appendAgentCoachingFeedback(event, storage);
      return Promise.resolve();
    },
    installArtifact: async (draft: string, harness?: string, kind?: string) => {
      const result = await desktopApi.installCoachingArtifact(
        draft,
        harness,
        kind
      );
      if (!result.ok) {
        throw new Error(result.message);
      }
      return result.output;
    },
  };
}
