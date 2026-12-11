import {
  numberedDirectives,
  pullCallInDirective,
  terminalDeliveries,
  terminalPlans,
} from "./segment-deliveries.ts";
import {
  isPrompt,
  issueTarget,
  SegmentKind as Kind,
  PromptTrait,
  type SegmentEvent,
  segmentLowerBound,
  unique,
} from "./segment-events.ts";

type PaidExtent = { id: string; first: number; close: number };
type Active = { target: string; origin: SegmentEvent; lastTurn: number };
type Pick = { target: string; kind: Kind; status?: boolean };
type LocalPick = { present: boolean; pick?: Pick };

export function segmentTargets(
  tape: readonly SegmentEvent[],
  requests: readonly PaidExtent[],
  seed?: SegmentEvent
): Map<string, string> {
  const events = numberedDirectives(tape);
  const files = terminalDeliveries(events);
  const plans = terminalPlans(events);
  const state = new WorkingSegment(seed);
  const output = new Map<string, string>();
  let cursor = 0;
  for (const request of [...requests].sort((a, b) => a.close - b.close)) {
    for (
      let event = events[cursor];
      event && event.line <= request.close;
      event = events[cursor]
    ) {
      state.step(event);
      cursor += 1;
    }
    const local = localWrite(events, request, state.promptLine);
    const active = state.target();
    const delivery = files.get(state.promptLine);
    const plan = plans.get(state.promptLine);
    const pick = local.present ? local.pick : active;
    const publication = pick && publicationKinds.has(pick.kind);
    let target = pick?.target;
    if (!(publication || pick?.status) && plan && plan.start <= request.close) {
      target = plan.target;
    } else if (!publication && delivery) {
      target = delivery;
    }
    if (target && !(local.present && !local.pick)) {
      output.set(request.id, target);
    }
  }
  return output;
}

class WorkingSegment {
  private active?: Active;
  private request?: SegmentEvent;
  private checkout = "";
  private branch = "";
  private turn = 0;
  private promptTime?: number;
  private number?: string;
  private numberConflict = false;
  private hardConflict = false;
  private readonly byCheckout = new Map<string, SegmentEvent>();
  private readonly pulls = new Map<string, Map<string, SegmentEvent>>();
  private readonly authored = new Set<string>();
  private readonly publicationOrigin = new Map<string, string>();
  private readonly candidates = new Set<string>();
  private goalLine?: number;
  promptLine = 0;

  private readonly seed?: SegmentEvent;

  constructor(seed?: SegmentEvent) {
    this.seed = seed;
    if (seed) {
      this.open(seed);
    }
  }

  target(): Pick | undefined {
    if (this.active && !this.numberConflict) {
      return { target: this.active.target, kind: this.active.origin.kind };
    }
  }

  step(event: SegmentEvent): void {
    if (isPrompt(event)) {
      this.prompt(event);
      return;
    }
    const target = event.targets[0];
    if (event.kind === Kind.NativeStart || event.kind === Kind.Gap) {
      this.nativeStart(event.line, event.kind === Kind.NativeStart);
    } else if (event.kind === Kind.DocumentCreate || event.kind === Kind.Goal) {
      this.authorship(event, target);
    } else if (checkoutKinds.has(event.kind)) {
      this.changeCheckout(event, target);
    } else if (target && !this.delayed(event)) {
      this.observeTarget(event, target);
    }
  }

  private open(event: SegmentEvent): void {
    const target = event.targets[0];
    this.active = target
      ? { target, origin: event, lastTurn: this.turn }
      : undefined;
  }

  private nativeStart(line: number, restoreSeed: boolean): void {
    this.active = undefined;
    this.pulls.clear();
    this.authored.clear();
    this.publicationOrigin.clear();
    this.byCheckout.clear();
    this.candidates.clear();
    this.hardConflict = false;
    this.numberConflict = false;
    this.number = undefined;
    this.request = undefined;
    this.goalLine = undefined;
    this.promptLine = line;
    if (restoreSeed && this.seed) {
      this.open(this.seed);
    }
  }

  private prompt(event: SegmentEvent): void {
    const previous = this.request;
    this.turn += 1;
    this.promptLine = event.line;
    this.request = event;
    this.number = event.kind === Kind.Number ? event.targets[0] : undefined;
    this.numberConflict = false;
    this.candidates.clear();
    const prior =
      this.priorPlan(event) ??
      this.priorPull(event) ??
      this.continuingPublication(event, previous);
    const elapsed =
      event.time && this.promptTime ? event.time - this.promptTime : 0;
    this.promptTime = event.time ?? this.promptTime;
    this.hardConflict = event.kind === Kind.Ambiguous;
    const chosen =
      prior ?? this.declaredScope(event) ?? this.implementationIssue(event);
    if (chosen) {
      this.hardConflict = false;
      this.open({ ...event, kind: Kind.Directive, targets: [chosen] });
    } else if (directives.has(event.kind)) {
      this.open(event);
    } else if (event.kind !== Kind.Follow || elapsed >= eightHours) {
      this.active = undefined;
    }
  }

  private declaredScope(event: SegmentEvent): string | undefined {
    if (
      !declarationKinds.has(event.kind) ||
      event.hints?.some((target) => target.includes("#"))
    ) {
      return;
    }
    const declared = event.declared ?? [];
    const branches = declared.filter((target) => target.includes("/"));
    const tickets = declared.filter((target) => !target.includes("/"));
    if (!tickets.length) {
      return unique(branches);
    }
    if (!branches.length || branches.includes(this.branch)) {
      return unique(tickets);
    }
  }

  private priorPlan(event: SegmentEvent): string | undefined {
    if (
      event.kind === Kind.Reset ||
      event.kind === Kind.Number ||
      event.targets.some(isPull)
    ) {
      return;
    }
    const hints = event.hints ?? [];
    return unique(
      hints.filter(
        (hint) =>
          this.authored.has(hint) &&
          hints.some(
            (name) =>
              name.toUpperCase().startsWith(`${hint}-`) && planOutput.test(name)
          )
      )
    );
  }

  private priorPull(event: SegmentEvent): string | undefined {
    if (!priorPullKinds.has(event.kind)) {
      return;
    }
    const bare = event.hints?.filter((target) => target.startsWith("#")) ?? [];
    const identity = unique(bare)?.slice(1);
    const alias =
      identity && bare.length ? this.pulls.get(identity) : undefined;
    if (alias?.size !== 1) {
      return;
    }
    const proof = alias.values().next().value;
    const target = proof?.targets[0];
    if (
      target &&
      !event.hints?.some((hint) => isPull(hint) && hint !== target) &&
      (proof.kind === Kind.PullCreate || this.active?.target === target)
    ) {
      return target;
    }
  }

  private continuingPublication(
    event: SegmentEvent,
    previous?: SegmentEvent
  ): string | undefined {
    const candidate = this.active?.target;
    if (
      !(
        previous &&
        candidate &&
        event.traits?.includes(PromptTrait.PullAction) &&
        declarationKindsWithDirective.has(event.kind)
      ) ||
      this.pull(candidate)?.kind !== Kind.PullCreate
    ) {
      return;
    }
    const issue = issueTarget(event.targets);
    if (
      issue &&
      (issueTarget(previous.targets) === issue ||
        this.publicationOrigin.get(candidate) === issue)
    ) {
      return candidate;
    }
  }

  private implementationIssue(event: SegmentEvent): string | undefined {
    if (
      event.kind === Kind.Ambiguous &&
      event.traits?.includes(PromptTrait.Implementation) &&
      event.targets.some((target) => this.authored.has(target))
    ) {
      return issueTarget(event.targets);
    }
  }

  private authorship(event: SegmentEvent, target?: string): void {
    if (!target || (event.callTurn && event.callTurn !== this.promptLine)) {
      return;
    }
    if (event.kind === Kind.Goal) {
      this.goalLine = this.promptLine;
      if (!(this.active && publicationKinds.has(this.active.origin.kind))) {
        this.open(event);
      }
    } else if (target.startsWith("PLN-")) {
      this.authored.add(target);
      if (this.goalLine === this.promptLine) {
        this.open(event);
      }
    }
  }

  private changeCheckout(event: SegmentEvent, target?: string): void {
    if (this.delayed(event)) {
      return;
    }
    const cwd = event.cwd ?? "";
    switch (event.kind) {
      case Kind.CheckoutIntent:
        this.byCheckout.delete(cwd);
        this.pulls.clear();
        if (!this.checkout || this.checkout === cwd) {
          this.active = undefined;
        }
        return;
      case Kind.Checkout:
        this.ambientCheckout(event, cwd, target ?? "");
        return;
      case Kind.BranchRead:
        if (this.active) {
          this.refresh(target);
          return;
        }
        break;
      case Kind.BranchSwitch:
        this.pulls.clear();
        this.branch = target ?? "";
        this.byCheckout.delete(cwd);
        break;
      default:
        break;
    }
    if (cwd) {
      this.checkout = cwd;
    }
    if (target) {
      this.open(event);
      this.candidates.clear();
      this.hardConflict = false;
    }
  }

  private ambientCheckout(
    event: SegmentEvent,
    cwd: string,
    target: string
  ): void {
    const changed = this.checkout !== cwd;
    if (
      this.active &&
      (!target || isPrompt(this.active.origin)) &&
      (!target || changed || this.refresh(target))
    ) {
      this.checkout = cwd;
      this.branch = target;
      return;
    }
    if (!changed && this.branch === target) {
      return;
    }
    this.checkout = cwd;
    this.branch = target;
    if ((event.detail === "initial" && this.active) || this.refresh(target)) {
      return;
    }
    this.candidates.clear();
    this.open(event);
  }

  private refresh(target?: string): boolean {
    if (this.active && this.active.target === target) {
      this.active.lastTurn = this.turn;
      return true;
    }
    return false;
  }

  private delayed(event: SegmentEvent): boolean {
    return Boolean(event.call && event.call < this.promptLine);
  }

  private pull(target: string): SegmentEvent | undefined {
    const number = pullNumber(target);
    return number === undefined
      ? undefined
      : this.pulls.get(number)?.get(target);
  }

  private observeTarget(event: SegmentEvent, target: string): void {
    const { kind } = event;
    const number = pullNumber(target);
    if (number && settledPullKinds.has(kind)) {
      const aliases = this.pulls.get(number) ?? new Map<string, SegmentEvent>();
      if (!aliases.has(target) || kind === Kind.PullCreate) {
        aliases.set(target, event);
      }
      this.pulls.set(number, aliases);
    }
    if (this.refresh(target)) {
      return;
    }
    if (kind === Kind.PullCreate) {
      const issue = issueTarget(this.request?.targets ?? []);
      if (issue) {
        this.publicationOrigin.set(target, issue);
      }
      if (event.cwd) {
        this.byCheckout.set(event.cwd, event);
      }
      this.open(event);
      this.candidates.clear();
      return;
    }
    if (reads.has(kind) || writes.has(kind)) {
      this.observeAction(event, target);
    }
  }

  private observeNumberedPull(event: SegmentEvent, target: string): void {
    if (!pullCallInDirective(event, this.promptLine)) {
      return;
    }
    if (
      this.active &&
      isPull(this.active.target) &&
      this.active.target !== target
    ) {
      this.numberConflict = true;
    }
    this.open(event);
  }

  private observeAction(event: SegmentEvent, target: string): void {
    const { kind } = event;
    const intent = kind.endsWith("_intent");
    if (this.number && pullNumber(target) === this.number) {
      this.observeNumberedPull(event, target);
      return;
    }
    if (intent && this.hardConflict) {
      return;
    }
    this.candidates.add(target);
    const active = this.active;
    if (!active) {
      if (!this.hardConflict || (writes.has(kind) && !intent)) {
        this.open(event);
      }
      return;
    }
    const old = active.origin.kind;
    if (pullActions.has(kind) && this.publishedInScope(event.cwd, target)) {
      this.open(event);
    } else if (
      old === Kind.Checkout &&
      (writes.has(kind) || kind === Kind.PullRead)
    ) {
      this.open(event);
    } else if (reads.has(old) || writes.has(old)) {
      this.changeNativeAction(event, old, active.lastTurn, intent);
    }
  }

  private publishedInScope(cwd: string | undefined, target: string): boolean {
    return (
      this.byCheckout.get(cwd ?? "")?.targets[0] === target ||
      this.pull(target)?.kind === Kind.PullCreate
    );
  }

  private changeNativeAction(
    event: SegmentEvent,
    old: Kind,
    lastTurn: number,
    intent: boolean
  ): void {
    const { kind } = event;
    if (this.candidates.size >= 2) {
      if (writes.has(kind) && reads.has(old) && !intent) {
        this.open(event);
      }
    } else if (
      lastTurn < this.turn &&
      (writes.has(kind) || kind === Kind.PullRead || kind === Kind.DocumentRead)
    ) {
      this.open(event);
    }
  }
}

function localWrite(
  events: readonly SegmentEvent[],
  request: PaidExtent,
  promptLine: number
): LocalPick {
  const candidates = new Map<string, SegmentEvent>();
  const end = request.close + resultGraceLines;
  let i = segmentLowerBound(events, request.first);
  for (let event = events[i]; event && event.line <= end; event = events[i]) {
    i += 1;
    const target = event.targets[0];
    const call = event.call ?? event.line;
    if (
      target &&
      localWrites.has(event.kind) &&
      call >= request.first &&
      call <= request.close &&
      event.callTurn === promptLine &&
      (!candidates.has(target) || event.kind === Kind.DocumentWrite)
    ) {
      candidates.set(target, event);
    }
  }
  const item = unique(candidates.values());
  const target = item?.targets[0];
  return {
    present: candidates.size > 0,
    pick:
      item && target
        ? { target, kind: item.kind, status: item.detail === "status" }
        : undefined,
  };
}

function isPull(target: string): boolean {
  return target.includes("#") && !target.startsWith("#");
}

function pullNumber(target: string): string | undefined {
  const separator = target.lastIndexOf("#");
  if (separator >= 0) {
    return target.slice(separator + 1);
  }
}

const resultGraceLines = 12;
const eightHours = 8 * 60 * 60 * 1000;
const planOutput = /\.(?:mdx?|txt)$/i;
const directives = new Set<Kind>([Kind.Directive, Kind.Delivery, Kind.Mention]);
const declarationKinds = new Set<Kind>([
  Kind.Follow,
  Kind.Ambiguous,
  Kind.Mention,
]);
const declarationKindsWithDirective = new Set<Kind>([
  Kind.Directive,
  Kind.Ambiguous,
  Kind.Mention,
]);
const priorPullKinds = new Set<Kind>([...declarationKinds, Kind.Directive]);
const checkoutKinds = new Set<Kind>([
  Kind.Checkout,
  Kind.CheckoutIntent,
  Kind.BranchRead,
  Kind.BranchSwitch,
  Kind.PullCheckout,
]);
const publicationKinds = new Set<Kind>([Kind.PullCreate, Kind.PullCheckout]);
const settledPullKinds = new Set<Kind>([
  ...publicationKinds,
  Kind.PullRead,
  Kind.PullMutate,
]);
const pullActions = new Set<Kind>([
  Kind.PullReadIntent,
  Kind.PullRead,
  Kind.PullMutate,
  Kind.PullMutateIntent,
]);
const reads = new Set<Kind>([
  Kind.PullRead,
  Kind.PullReadIntent,
  Kind.DocumentRead,
  Kind.DocumentReadIntent,
  Kind.FileRead,
]);
const writes = new Set<Kind>([
  Kind.PullMutate,
  Kind.PullMutateIntent,
  Kind.DocumentWrite,
  Kind.DocumentWriteIntent,
  Kind.FileWrite,
  Kind.FileWriteIntent,
]);
const localWrites = new Set<Kind>([
  Kind.DocumentWriteIntent,
  Kind.DocumentWrite,
  Kind.FileWrite,
]);
