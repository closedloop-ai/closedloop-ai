import { normalizeComponentKey } from "./agent-component-analytics.ts";
import { AgentComponentInvocationKind } from "./agent-component-invocation.ts";

export const AgentComponentOutputFamily = {
  Production: "production",
  Critique: "critique",
  None: "none",
} as const;
export type AgentComponentOutputFamily =
  (typeof AgentComponentOutputFamily)[keyof typeof AgentComponentOutputFamily];

export type AgentComponentMeasurableOutputFamily =
  | typeof AgentComponentOutputFamily.Production
  | typeof AgentComponentOutputFamily.Critique;

export const AgentComponentOutputDeclaration = {
  Production: AgentComponentOutputFamily.Production,
  Critique: AgentComponentOutputFamily.Critique,
  None: AgentComponentOutputFamily.None,
  Unclassified: "unclassified",
} as const;
export type AgentComponentOutputDeclaration =
  (typeof AgentComponentOutputDeclaration)[keyof typeof AgentComponentOutputDeclaration];

export const AgentComponentOutputResolution = {
  ByKind: "by_kind",
  ByComponentKey: "by_component_key",
} as const;
export type AgentComponentOutputResolution =
  (typeof AgentComponentOutputResolution)[keyof typeof AgentComponentOutputResolution];

export type AgentComponentKindOutputRule =
  | {
      readonly resolution: typeof AgentComponentOutputResolution.ByKind;
      readonly declaration: AgentComponentOutputDeclaration;
    }
  | {
      readonly resolution: typeof AgentComponentOutputResolution.ByComponentKey;
    };

const AGENT_COMPONENT_KIND_OUTPUT_RULE_ENTRIES: Record<
  AgentComponentInvocationKind,
  AgentComponentKindOutputRule
> = {
  [AgentComponentInvocationKind.Tool]: {
    resolution: AgentComponentOutputResolution.ByKind,
    declaration: AgentComponentOutputDeclaration.None,
  },
  [AgentComponentInvocationKind.Mcp]: {
    resolution: AgentComponentOutputResolution.ByKind,
    declaration: AgentComponentOutputDeclaration.None,
  },
  [AgentComponentInvocationKind.Hook]: {
    resolution: AgentComponentOutputResolution.ByKind,
    declaration: AgentComponentOutputDeclaration.None,
  },
  [AgentComponentInvocationKind.Orchestration]: {
    resolution: AgentComponentOutputResolution.ByKind,
    declaration: AgentComponentOutputDeclaration.None,
  },
  [AgentComponentInvocationKind.Command]: {
    resolution: AgentComponentOutputResolution.ByKind,
    declaration: AgentComponentOutputDeclaration.None,
  },
  [AgentComponentInvocationKind.Skill]: {
    resolution: AgentComponentOutputResolution.ByKind,
    declaration: AgentComponentOutputDeclaration.Unclassified,
  },
  [AgentComponentInvocationKind.Subagent]: {
    resolution: AgentComponentOutputResolution.ByComponentKey,
  },
};

export const AGENT_COMPONENT_KIND_OUTPUT_RULE: Record<
  AgentComponentInvocationKind,
  AgentComponentKindOutputRule
> = Object.assign(
  Object.create(null),
  AGENT_COMPONENT_KIND_OUTPUT_RULE_ENTRIES
);

const SUBAGENT_COMPONENT_OUTPUT_DECLARATION_ENTRIES: Readonly<
  Record<string, AgentComponentOutputFamily>
> = {
  "review-soul": AgentComponentOutputFamily.Critique,
  "design-engineer": AgentComponentOutputFamily.Production,
  "code:pre-explorer": AgentComponentOutputFamily.None,
  "code-review:code-review-worker": AgentComponentOutputFamily.Critique,
  "code-review:code-review-worker-graph": AgentComponentOutputFamily.Critique,
};

export const SUBAGENT_COMPONENT_OUTPUT_DECLARATION: Readonly<
  Record<string, AgentComponentOutputFamily>
> = Object.assign(
  Object.create(null),
  SUBAGENT_COMPONENT_OUTPUT_DECLARATION_ENTRIES
);

export const AgentComponentOutputAbsence = {
  NotReported: "not_reported",
  Unusable: "unusable",
} as const;
export type AgentComponentOutputAbsence =
  (typeof AgentComponentOutputAbsence)[keyof typeof AgentComponentOutputAbsence];

export const AgentComponentOutputReadState = {
  Measured: "measured",
  NotMeasured: "not_measured",
  NotApplicable: "not_applicable",
  Unknown: "unknown",
} as const;
export type AgentComponentOutputReadState =
  (typeof AgentComponentOutputReadState)[keyof typeof AgentComponentOutputReadState];

export type AgentComponentOutputValue =
  | {
      readonly state: typeof AgentComponentOutputReadState.Measured;
      readonly family: AgentComponentMeasurableOutputFamily;
      readonly value: number;
    }
  | {
      readonly state: typeof AgentComponentOutputReadState.NotMeasured;
      readonly family: AgentComponentMeasurableOutputFamily;
      readonly absence: AgentComponentOutputAbsence;
    }
  | { readonly state: typeof AgentComponentOutputReadState.NotApplicable }
  | { readonly state: typeof AgentComponentOutputReadState.Unknown };

export type AgentComponentOutputSubject = {
  readonly componentKind: AgentComponentInvocationKind;
  readonly componentKey: string;
};

export function resolveAgentComponentOutputDeclaration(
  subject: AgentComponentOutputSubject
): AgentComponentOutputDeclaration {
  if (!Object.hasOwn(AGENT_COMPONENT_KIND_OUTPUT_RULE, subject.componentKind)) {
    return AgentComponentOutputDeclaration.Unclassified;
  }
  const rule = AGENT_COMPONENT_KIND_OUTPUT_RULE[subject.componentKind];
  if (rule.resolution === AgentComponentOutputResolution.ByKind) {
    return rule.declaration;
  }
  const normalizedKey = normalizeComponentKey(subject.componentKey);
  return Object.hasOwn(SUBAGENT_COMPONENT_OUTPUT_DECLARATION, normalizedKey)
    ? SUBAGENT_COMPONENT_OUTPUT_DECLARATION[normalizedKey]
    : AgentComponentOutputDeclaration.Unclassified;
}

function isUsableOutputCount(count: number): boolean {
  return Number.isSafeInteger(count) && count >= 0;
}

export function resolveAgentComponentOutputValue(
  subject: AgentComponentOutputSubject & {
    readonly measuredCount: number | null | undefined;
  }
): AgentComponentOutputValue {
  const declaration = resolveAgentComponentOutputDeclaration(subject);
  if (declaration === AgentComponentOutputDeclaration.Unclassified) {
    return { state: AgentComponentOutputReadState.Unknown };
  }
  if (declaration === AgentComponentOutputDeclaration.None) {
    return { state: AgentComponentOutputReadState.NotApplicable };
  }
  const family = declaration;
  if (subject.measuredCount === null || subject.measuredCount === undefined) {
    return {
      state: AgentComponentOutputReadState.NotMeasured,
      family,
      absence: AgentComponentOutputAbsence.NotReported,
    };
  }
  if (!isUsableOutputCount(subject.measuredCount)) {
    return {
      state: AgentComponentOutputReadState.NotMeasured,
      family,
      absence: AgentComponentOutputAbsence.Unusable,
    };
  }
  return {
    state: AgentComponentOutputReadState.Measured,
    family,
    value: subject.measuredCount,
  };
}
