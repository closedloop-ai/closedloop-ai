import { AsyncLocalStorage } from "node:async_hooks";

export function runWithAttributionEvidenceGate<T>(
  handler: () => Promise<T>
): Promise<T> {
  if (storage().getStore()) {
    return handler();
  }
  return storage().run(new Map(), handler);
}

export function memoizeAttributionEvidenceGate(
  organizationId: string,
  evaluate: () => Promise<boolean | null>
): Promise<boolean | null> {
  const answers = storage().getStore();
  if (!answers) {
    return evaluate();
  }
  const held = answers.get(organizationId);
  if (held) {
    return held.pending;
  }
  const answer: GateAnswer = { pending: evaluate() };
  answer.pending.then(
    (settled) => {
      answer.settled = settled;
    },
    () => undefined
  );
  answers.set(organizationId, answer);
  return answer.pending;
}

export function settledAttributionEvidenceGate(
  organizationId: string
): boolean | null | undefined {
  return storage().getStore()?.get(organizationId)?.settled;
}

const ATTRIBUTION_EVIDENCE_GATE_STORAGE = Symbol.for(
  "closedloop.api.attributionEvidenceGateStorage"
);

type GateAnswer = {
  pending: Promise<boolean | null>;
  settled?: boolean | null;
};

type GateAnswers = Map<string, GateAnswer>;

type ScopeGlobal = typeof globalThis & {
  [ATTRIBUTION_EVIDENCE_GATE_STORAGE]?: AsyncLocalStorage<GateAnswers>;
};

function storage(): AsyncLocalStorage<GateAnswers> {
  const slot = globalThis as ScopeGlobal;
  slot[ATTRIBUTION_EVIDENCE_GATE_STORAGE] ??= new AsyncLocalStorage();
  return slot[ATTRIBUTION_EVIDENCE_GATE_STORAGE];
}
