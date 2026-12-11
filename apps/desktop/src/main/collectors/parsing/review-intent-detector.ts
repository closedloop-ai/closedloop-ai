import type { NormalizedSession } from "../types.js";
import { parseMsOrNull } from "./activity-segment-relabel.js";
import { isNegatedReviewIntent, isReviewFixPrompt } from "./rework-detector.js";

const COMMAND_NAME_SEPARATOR_RE = /[^a-z0-9]+/;

const REVIEW_NAME_WORD_RE = /^reviews?$/;

const REVIEW_OBJECT_VERB_RE =
  /^(?:appl(?:y|ies)|address|fix|resolve|respond|reply|triage|handle|process|incorporate|action|implement|close|dismiss|merge)$/;

export function isReviewRequestCommandName(name: string): boolean {
  const words = name
    .toLowerCase()
    .split(COMMAND_NAME_SEPARATOR_RE)
    .filter(Boolean);
  if (!words.some((word) => REVIEW_NAME_WORD_RE.test(word))) {
    return false;
  }
  return !words.some((word) => REVIEW_OBJECT_VERB_RE.test(word));
}

export const REVIEW_REQUEST_PROMPT_CUE =
  /\b(?:code[-\s]?)?review(?:s|ing)?\b(?:\W+\w+){0,3}?\W+(?:my|the|this|these|our|your)\s+(?:local\s+|current\s+|recent\s+|staged\s+|uncommitted\s+|latest\s+|new\s+)?(?:changes?|diff|code|work|implementation|branch|commits?|edits?|pr|pull\s+request)\b/i;

export const REVIEW_RERUN_PROMPT_CUE =
  /\b(?:re-?run|re-?do|repeat|restart|rerun|run|perform|do|start|kick\s+off)\b(?:\W+\w+){0,3}?\W+(?:the|that|this|another|a|one\s+more)\s+(?:code\s+)?reviews?\b/i;

export function isReviewRequestPrompt(text: string): boolean {
  if (isNegatedReviewIntent(text) || isReviewFixPrompt(text)) {
    return false;
  }
  return (
    REVIEW_REQUEST_PROMPT_CUE.test(text) || REVIEW_RERUN_PROMPT_CUE.test(text)
  );
}

export function computeReviewRequestMs(session: NormalizedSession): number[] {
  const times = new Set<number>();
  for (const item of [
    ...(session.slashCommands ?? []),
    ...(session.skills ?? []),
  ]) {
    if ("subagentId" in item && item.subagentId) {
      continue;
    }
    const ms = parseMsOrNull(item.timestamp);
    if (ms !== null && isReviewRequestCommandName(item.name)) {
      times.add(ms);
    }
  }
  for (const message of session.messages ?? []) {
    if (message.role !== "human") {
      continue;
    }
    const text = message.text?.trim();
    const ms = parseMsOrNull(message.timestamp);
    if (text && ms !== null && isReviewRequestPrompt(text)) {
      times.add(ms);
    }
  }
  return [...times].sort((a, b) => a - b);
}
