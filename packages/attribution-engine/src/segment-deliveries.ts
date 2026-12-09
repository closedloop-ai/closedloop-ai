import {
  isPrompt,
  issueTarget,
  SegmentKind as Kind,
  PromptTrait,
  type SegmentEvent,
  unique,
} from "./segment-events.ts";

type Episode = {
  issue?: string;
  prompts: number[];
  goal?: number;
  preparation: number[];
  receipts: SegmentEvent[];
};
type Plan = { target: string; start: number };

export function numberedDirectives(
  events: readonly SegmentEvent[]
): SegmentEvent[] {
  const output = [...events];
  let index: number | undefined;
  let candidates = new Set<string>();
  function finish(): void {
    const target = unique(candidates);
    const directive = index === undefined ? undefined : events[index];
    if (index !== undefined && directive && target) {
      const { line, cwd, time } = directive;
      output[index] = {
        line,
        cwd,
        time,
        kind: Kind.Directive,
        targets: [target],
      };
    }
  }
  for (const [i, event] of events.entries()) {
    if (boundary(event)) {
      finish();
      index = event.kind === Kind.Number ? i : undefined;
      candidates = new Set();
    } else if (index !== undefined && pullEvidence.has(event.kind)) {
      const target = event.targets[0];
      const directive = events[index];
      const number = directive?.targets[0];
      if (
        directive &&
        pullCallInDirective(event, directive.line) &&
        number &&
        target?.endsWith(`#${number}`)
      ) {
        candidates.add(target);
      }
    }
  }
  finish();
  return output;
}

export function pullCallInDirective(
  event: SegmentEvent,
  directive: number
): boolean {
  const call =
    event.call ?? (event.kind.endsWith("_intent") ? event.line : undefined);
  return (
    call !== undefined &&
    call > directive &&
    (event.callTurn === undefined || event.callTurn === directive)
  );
}

export function terminalDeliveries(
  events: readonly SegmentEvent[]
): Map<number, string> {
  const output = new Map<number, string>();
  let prompt: SegmentEvent | undefined;
  let candidates = new Set<string>();
  function finish(): void {
    const target = unique(candidates);
    if (prompt && target) {
      output.set(prompt.line, target);
    }
  }
  for (const event of events) {
    if (boundary(event)) {
      finish();
      prompt = isPrompt(event) ? event : undefined;
      candidates = new Set();
    }
    const target = event.targets[0];
    if (
      prompt &&
      target &&
      event.kind === Kind.FileWrite &&
      event.callTurn === prompt.line &&
      prompt.hints?.includes(target)
    ) {
      candidates.add(target);
    }
  }
  finish();
  return output;
}

export function terminalPlans(
  events: readonly SegmentEvent[]
): Map<number, Plan> {
  const episodes = new Map<number, Episode>();
  let promptLine: number | undefined;
  let active: Episode | undefined;
  for (const event of events) {
    if (isPrompt(event)) {
      const issue = issueTarget(event.targets);
      if (
        !(active && issue) ||
        issue !== active.issue ||
        !continuesDraft(event)
      ) {
        active = { issue, prompts: [], preparation: [], receipts: [] };
      }
      promptLine = event.line;
      active.prompts.push(promptLine);
      episodes.set(promptLine, active);
    } else if (boundary(event)) {
      active = undefined;
      promptLine = undefined;
    } else {
      observePreparation(event, promptLine, episodes);
    }
  }
  const output = new Map<number, Plan>();
  for (const episode of new Set(episodes.values())) {
    const plan = planReceipt(episode);
    if (plan) {
      for (const line of episode.prompts) {
        output.set(line, plan);
      }
    }
  }
  return output;
}

function observePreparation(
  event: SegmentEvent,
  prompt: number | undefined,
  episodes: ReadonlyMap<number, Episode>
): void {
  const { kind, callTurn, line } = event;
  const episode = callTurn === undefined ? undefined : episodes.get(callTurn);
  if (!episode) {
    return;
  }
  if (
    kind === Kind.DocumentCreate &&
    callTurn === prompt &&
    event.targets[0]?.startsWith("PLN-")
  ) {
    episode.receipts.push(event);
  } else if (kind === Kind.DraftStart) {
    episode.preparation.push(line);
  } else if (kind === Kind.Goal) {
    episode.goal ??= line;
  }
}

function planReceipt(episode: Episode): Plan | undefined {
  const target = unique(episode.receipts.map(({ targets }) => targets[0]));
  const firstReceipt = episode.receipts[0]?.line;
  if (target && episode.goal !== undefined && firstReceipt !== undefined) {
    const goal = episode.goal;
    const start =
      episode.preparation.find(
        (line) => line >= goal && line <= firstReceipt
      ) ?? goal;
    return { target, start };
  }
}

function continuesDraft(event: SegmentEvent): boolean {
  return (
    draftContinuations.has(event.kind) &&
    !event.traits?.includes(PromptTrait.PullAction)
  );
}

function boundary(event: SegmentEvent): boolean {
  return (
    isPrompt(event) ||
    event.kind === Kind.NativeStart ||
    event.kind === Kind.Gap ||
    event.kind === Kind.CheckoutIntent
  );
}

const draftContinuations = new Set<Kind>([
  Kind.Directive,
  Kind.Mention,
  Kind.Ambiguous,
]);
const pullEvidence = new Set<Kind>([
  Kind.PullRead,
  Kind.PullReadIntent,
  Kind.PullMutate,
  Kind.PullMutateIntent,
  Kind.PullCheckout,
  Kind.PullCreate,
]);
