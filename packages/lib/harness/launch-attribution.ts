export const LaunchThreadSource = {
  User: "user",
  Subagent: "subagent",
  Unstated: "unstated",
  Unknown: "unknown",
} as const;

export type LaunchThreadSource =
  (typeof LaunchThreadSource)[keyof typeof LaunchThreadSource];

export type HarnessLaunchAttribution = {
  threadSource: LaunchThreadSource;
  firstAttributedSkill?: string;
  observedSkillCount?: number;
  firstAttributedRecordIndex?: number;
  observedRecordCount?: number;
  promptSource?: string;
  agentRole?: string;
  agentNickname?: string;
  parentThreadId?: string;
  depth?: number;
};

const DRIVER_INJECTED_PROMPT_SOURCE = "sdk";

export function isAgentDrivenLaunch(
  attribution: HarnessLaunchAttribution | undefined
): boolean {
  if (!attribution) {
    return false;
  }
  return (
    attribution.threadSource === LaunchThreadSource.Subagent ||
    attribution.promptSource === DRIVER_INJECTED_PROMPT_SOURCE
  );
}

const KNOWN_LAUNCH_THREAD_SOURCES: ReadonlySet<string> = new Set(
  Object.values(LaunchThreadSource)
);

function isLaunchThreadSource(value: string): value is LaunchThreadSource {
  return KNOWN_LAUNCH_THREAD_SOURCES.has(value);
}

export function normalizeLaunchThreadSource(
  value: unknown
): LaunchThreadSource {
  if (typeof value !== "string" || value.length === 0) {
    return LaunchThreadSource.Unstated;
  }
  return isLaunchThreadSource(value) ? value : LaunchThreadSource.Unknown;
}

export const MAX_LAUNCH_ATTRIBUTION_VALUE_CHARS = 128;

type HarnessLaunchAttributionParts = Omit<
  HarnessLaunchAttribution,
  "threadSource"
> & { threadSource?: LaunchThreadSource };

export function buildHarnessLaunchAttribution(
  parts: HarnessLaunchAttributionParts
): HarnessLaunchAttribution | undefined {
  const { threadSource, ...rest } = parts;
  const skillRecorded = isRecordableFacetValue(rest[SKILL_NAME_KEY]);
  const optional: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(rest)) {
    if (!isRecordableFacetValue(value)) {
      continue;
    }
    if (SKILL_DEPENDENT_KEYS.has(key) && !skillRecorded) {
      continue;
    }
    optional[key] = value;
  }
  const statedSpawn =
    threadSource !== undefined && threadSource !== LaunchThreadSource.Unstated;
  if (Object.keys(optional).length === 0 && !statedSpawn) {
    return;
  }
  return {
    threadSource: threadSource ?? LaunchThreadSource.Unstated,
    ...optional,
  };
}

const SKILL_NAME_KEY =
  "firstAttributedSkill" satisfies keyof HarnessLaunchAttribution;

const SKILL_DEPENDENT_KEYS: ReadonlySet<string> = new Set([
  "observedSkillCount" satisfies keyof HarnessLaunchAttribution,
  "firstAttributedRecordIndex" satisfies keyof HarnessLaunchAttribution,
  "observedRecordCount" satisfies keyof HarnessLaunchAttribution,
]);

function isRecordableFacetValue(value: unknown): boolean {
  if (value === undefined || value === null || value === "") {
    return false;
  }
  return !(
    typeof value === "string" &&
    value.length > MAX_LAUNCH_ATTRIBUTION_VALUE_CHARS
  );
}
