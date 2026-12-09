import { redactSecrets } from "@repo/lib/security/redact-secrets";
import { eventRole } from "../../../shared/event-role";
import {
  countNearbyErrors,
  frustrationScore,
} from "../../../shared/frustration-score";
import { extractShellCommand } from "./agent-coaching-model";
import type {
  AgentCoachingGroundedMetrics,
  AgentCoachingInput,
  PeakFrustrationSignal,
} from "./agent-coaching-types";

const DEFAULT_LOOKBACK_DAYS = 30;
const SHELL_TOOL_PATTERN = /bash|exec_command|shell/i;
const RTK_PREFIX_PATTERN = /^\s*rtk\s/;
const WHITESPACE_PATTERN = /\s+/;
const REPEATED_FAMILY_MIN_COUNT = 3;
const TOP_FAMILY_LIMIT = 6;

const USER_EVENT_PATTERN = /user|prompt|steer/i;
const FRUSTRATION_MIN_SCORE = 2;
const FRUSTRATION_EXCERPT_MAX_CHARS = 160;
const WHITESPACE_RUN_PATTERN = /\s+/g;
const PLAN_MODE_MARKER_PATTERN =
  /exit_?plan_?mode|update_?plan|\bplan[_ ]?mode\b/i;
const TOP_PROMPT_LIMIT = 5;
const MAX_PROMPT_PREVIEW_CHARS = 120;
const NIGHT_OWL_END_HOUR = 6;
const NIGHT_OWL_LABEL_THRESHOLD = 0.25;
const HOURS_PER_DAY = 24;
const DAYS_PER_WEEK = 7;
const WEEKDAY_LABELS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

function resolveLookbackDays(
  requestedLookbackDays: number | null | undefined,
  reportedWindowDays: number | undefined
): number {
  if (typeof reportedWindowDays === "number" && reportedWindowDays > 0) {
    return reportedWindowDays;
  }
  if (requestedLookbackDays === null) {
    return 0;
  }
  if (
    typeof requestedLookbackDays === "number" &&
    Number.isFinite(requestedLookbackDays) &&
    requestedLookbackDays > 0
  ) {
    return requestedLookbackDays;
  }
  return DEFAULT_LOOKBACK_DAYS;
}

export function summarizeLookback(
  input: AgentCoachingInput,
  requestedLookbackDays?: number | null
): AgentCoachingGroundedMetrics {
  const analytics = input.analytics;
  const inputTokens = analytics?.tokens.totalInputTokens ?? 0;
  const outputTokens = analytics?.tokens.totalOutputTokens ?? 0;
  const byDay = analytics?.tokens.byDay ?? [];
  const estimatedCostUsd = sumOptionalCost(byDay);

  return {
    lookbackDays: resolveLookbackDays(
      requestedLookbackDays,
      analytics?.tokens.windowDays
    ),
    sessionsAnalyzed:
      analytics?.totalSessions ?? input.workflow?.stats.totalSessions ?? 0,
    eventsAnalyzed: analytics?.totalEvents ?? input.recentEvents.length,
    eventsAnalyzedIsAllTime: analytics?.totalEvents != null,
    totalInputTokens: inputTokens,
    totalOutputTokens: outputTokens,
    totalTokens: inputTokens + outputTokens,
    estimatedCostUsd,
    avgSessionDurationSec: input.workflow?.stats.avgDurationSec ?? null,
    unwrappedShellCommandRatio: computeUnwrappedShellRatio(input.recentEvents),
    shellCommandsSampled: countShellCommandsSampled(input.recentEvents),
    repeatedCommandFamilies: computeRepeatedFamilies(input.recentEvents),
    totalSkillInvocations: input.skillsUnavailable
      ? null
      : input.skills.reduce((sum, skill) => sum + skill.invocationCount, 0),
    peakFrustration: computePeakFrustration(input.recentEvents),
    modelMix: computeModelMix(analytics),
    planModeRatio: computePlanModeRatio(input.recentEvents),
    topPrompts: computeTopPrompts(input.recentEvents),
    sessionCadence: computeSessionCadence(input.recentEvents),
  };
}

export function hasSubstantiveCoachingActivity(
  input: AgentCoachingInput
): boolean {
  return (
    groundedMetricsHaveActivity(summarizeLookback(input)) ||
    input.recentEvents.length > 0
  );
}

export function groundedMetricsHaveActivity(
  metrics: AgentCoachingGroundedMetrics | null
): boolean {
  return (
    metrics !== null &&
    (metrics.sessionsAnalyzed > 0 ||
      metrics.eventsAnalyzed > 0 ||
      metrics.totalTokens > 0)
  );
}

export function computePeakFrustration(
  events: AgentCoachingInput["recentEvents"]
): PeakFrustrationSignal | null {
  let best: PeakFrustrationSignal | null = null;
  for (let index = 0; index < events.length; index += 1) {
    const event = events[index];
    if (!isUserEvent(event)) {
      continue;
    }
    const text = userTurnText(event);
    if (!text) {
      continue;
    }
    const nearbyErrorCount = countNearbyErrors(events, index);
    const score = frustrationScore(text) + nearbyErrorCount;
    if (score < FRUSTRATION_MIN_SCORE) {
      continue;
    }
    if (!best || score > best.score) {
      best = {
        score,
        nearbyErrorCount,
        excerpt: redactExcerpt(text),
        sessionName: event.sessionName
          ? redactSecrets(event.sessionName)
          : event.sessionName,
      };
    }
  }
  return best;
}

function isUserEvent(
  event: AgentCoachingInput["recentEvents"][number]
): boolean {
  return USER_EVENT_PATTERN.test(event.eventType);
}

function userTurnText(
  event: AgentCoachingInput["recentEvents"][number]
): string {
  return (event.summary ?? event.data ?? "").trim();
}

function redactExcerpt(text: string): string {
  const redacted = redactSecrets(text)
    .replace(WHITESPACE_RUN_PATTERN, " ")
    .trim();
  if (redacted.length <= FRUSTRATION_EXCERPT_MAX_CHARS) {
    return redacted;
  }
  return `${redacted.slice(0, FRUSTRATION_EXCERPT_MAX_CHARS)}…`;
}

function computeModelMix(
  analytics: AgentCoachingInput["analytics"]
): AgentCoachingGroundedMetrics["modelMix"] {
  const byModel = analytics?.tokens.byModel ?? [];
  const rows = byModel
    .map((entry) => ({
      model: entry.model,
      tokens: entry.inputTokens + entry.outputTokens,
      sessions: entry.sessions,
    }))
    .filter((row) => row.tokens > 0);
  const totalTokens = rows.reduce((sum, row) => sum + row.tokens, 0);
  if (rows.length === 0 || totalTokens === 0) {
    return null;
  }
  return rows
    .map((row) => ({
      model: row.model,
      tokens: row.tokens,
      share: row.tokens / totalTokens,
      sessions: row.sessions,
    }))
    .sort((a, b) => b.share - a.share || a.model.localeCompare(b.model));
}

function computePlanModeRatio(
  events: AgentCoachingInput["recentEvents"]
): number | null {
  const sessionsWithMarker = new Set<string>();
  const allSessions = new Set<string>();
  let sawAnyMarker = false;
  for (const event of events) {
    allSessions.add(event.sessionId);
    if (isPlanModeEvent(event)) {
      sawAnyMarker = true;
      sessionsWithMarker.add(event.sessionId);
    }
  }
  if (!sawAnyMarker || allSessions.size === 0) {
    return null;
  }
  return sessionsWithMarker.size / allSessions.size;
}

function isPlanModeEvent(
  event: AgentCoachingInput["recentEvents"][number]
): boolean {
  const haystack = `${event.toolName ?? ""} ${event.summary ?? ""}`;
  return PLAN_MODE_MARKER_PATTERN.test(haystack);
}

function computeTopPrompts(
  events: AgentCoachingInput["recentEvents"]
): AgentCoachingGroundedMetrics["topPrompts"] {
  const prompts = events
    .filter((event) => eventRole(event.eventType) === "human")
    .map((event) => (event.summary ?? event.data ?? "").trim())
    .filter((text) => text.length > 0);
  if (prompts.length === 0) {
    return null;
  }

  const totalChars = prompts.reduce((sum, text) => sum + text.length, 0);
  const counts = new Map<string, { text: string; count: number }>();
  for (const text of prompts) {
    const key = normalizePrompt(text);
    const existing = counts.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      counts.set(key, {
        text: truncatePrompt(redactSecrets(text)),
        count: 1,
      });
    }
  }

  const ranked = [...counts.values()]
    .sort((a, b) => b.count - a.count || a.text.localeCompare(b.text))
    .slice(0, TOP_PROMPT_LIMIT);
  return {
    prompts: ranked,
    avgPromptChars: Math.round(totalChars / prompts.length),
  };
}

function normalizePrompt(text: string): string {
  return text.toLowerCase().replace(WHITESPACE_PATTERN, " ").trim();
}

function truncatePrompt(text: string): string {
  const collapsed = text.replace(WHITESPACE_PATTERN, " ").trim();
  return collapsed.length <= MAX_PROMPT_PREVIEW_CHARS
    ? collapsed
    : `${collapsed.slice(0, MAX_PROMPT_PREVIEW_CHARS)}…`;
}

function computeSessionCadence(
  events: AgentCoachingInput["recentEvents"]
): AgentCoachingGroundedMetrics["sessionCadence"] {
  const byHour = new Array<number>(HOURS_PER_DAY).fill(0);
  const byWeekday = new Array<number>(DAYS_PER_WEEK).fill(0);
  let total = 0;
  let nightCount = 0;
  for (const event of events) {
    if (!event.createdAt) {
      continue;
    }
    const date = new Date(event.createdAt);
    if (Number.isNaN(date.getTime())) {
      continue;
    }
    const hour = date.getHours();
    byHour[hour] += 1;
    byWeekday[date.getDay()] += 1;
    total += 1;
    if (hour < NIGHT_OWL_END_HOUR) {
      nightCount += 1;
    }
  }
  if (total === 0) {
    return null;
  }
  const nightOwlRatio = nightCount / total;
  return {
    byHour,
    byWeekday,
    nightOwlRatio,
    label: cadenceLabel(byHour, byWeekday, nightOwlRatio),
  };
}

function cadenceLabel(
  byHour: number[],
  byWeekday: number[],
  nightOwlRatio: number
): string {
  if (nightOwlRatio >= NIGHT_OWL_LABEL_THRESHOLD) {
    return `night owl: ${Math.round(nightOwlRatio * 100)}% of activity after midnight`;
  }
  const peakHour = indexOfMax(byHour);
  const peakWeekday = indexOfMax(byWeekday);
  return `most active around ${formatHour(peakHour)} on ${WEEKDAY_LABELS[peakWeekday]}`;
}

function indexOfMax(counts: number[]): number {
  let bestIndex = 0;
  let best = counts[0] ?? 0;
  for (let i = 1; i < counts.length; i += 1) {
    if ((counts[i] ?? 0) > best) {
      best = counts[i] ?? 0;
      bestIndex = i;
    }
  }
  return bestIndex;
}

function formatHour(hour: number): string {
  const suffix = hour < 12 ? "am" : "pm";
  const twelve = hour % 12 === 0 ? 12 : hour % 12;
  return `${twelve}${suffix}`;
}

function sumOptionalCost(
  rows: ReadonlyArray<{ estimatedCostUsd?: number }>
): number | null {
  const costRows = rows.filter(
    (row) => typeof row.estimatedCostUsd === "number"
  );
  return costRows.length > 0
    ? costRows.reduce((sum, row) => sum + (row.estimatedCostUsd ?? 0), 0)
    : null;
}

function isShellEvent(
  event: AgentCoachingInput["recentEvents"][number]
): boolean {
  return Boolean(event.toolName && SHELL_TOOL_PATTERN.test(event.toolName));
}

function sampledShellCommands(
  events: AgentCoachingInput["recentEvents"]
): string[] {
  const commands: string[] = [];
  for (const event of events) {
    if (!isShellEvent(event)) {
      continue;
    }
    const command = extractShellCommand(event);
    if (command) {
      commands.push(command);
    }
  }
  return commands;
}

function countShellCommandsSampled(
  events: AgentCoachingInput["recentEvents"]
): number {
  return sampledShellCommands(events).length;
}

function computeUnwrappedShellRatio(
  events: AgentCoachingInput["recentEvents"]
): number | null {
  const shellCommands = sampledShellCommands(events);
  if (shellCommands.length === 0) {
    return null;
  }
  const unwrapped = shellCommands.filter(
    (command) => !RTK_PREFIX_PATTERN.test(command)
  ).length;
  return unwrapped / shellCommands.length;
}

function computeRepeatedFamilies(
  events: AgentCoachingInput["recentEvents"]
): AgentCoachingGroundedMetrics["repeatedCommandFamilies"] {
  const families = new Map<string, { count: number; totalChars: number }>();
  for (const event of events) {
    if (!isShellEvent(event)) {
      continue;
    }
    const command = extractShellCommand(event)?.trim();
    if (!command) {
      continue;
    }
    const family = commandFamily(command);
    if (!family) {
      continue;
    }
    const existing = families.get(family) ?? { count: 0, totalChars: 0 };
    existing.count += 1;
    existing.totalChars += command.length;
    families.set(family, existing);
  }

  return [...families.entries()]
    .filter(([, stats]) => stats.count >= REPEATED_FAMILY_MIN_COUNT)
    .map(([family, stats]) => ({
      family,
      count: stats.count,
      avgCommandChars: Math.round(stats.totalChars / stats.count),
    }))
    .sort((a, b) => b.count - a.count)
    .slice(0, TOP_FAMILY_LIMIT);
}

function commandFamily(command: string): string {
  const tokens = command.split(WHITESPACE_PATTERN).filter(Boolean);
  const offset = tokens[0] === "rtk" ? 1 : 0;
  const head = tokens[offset];
  const sub = tokens[offset + 1];
  if (!head) {
    return "";
  }
  if ((head === "git" || head === "gh" || head === "pnpm") && sub) {
    return `${head} ${sub}`;
  }
  return head;
}
