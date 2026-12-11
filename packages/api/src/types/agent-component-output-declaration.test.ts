import { describe, expect, it } from "vitest";
import {
  AgentComponentKind,
  isLocPerDollarVerifiableKind,
} from "./agent-component.ts";
import type { AgentComponentInvocationKind } from "./agent-component-invocation.ts";
import {
  AGENT_COMPONENT_KIND_OUTPUT_RULE,
  type AgentComponentKindOutputRule,
  resolveAgentComponentOutputDeclaration,
  resolveAgentComponentOutputValue,
  SUBAGENT_COMPONENT_OUTPUT_DECLARATION,
} from "./agent-component-output-declaration.ts";

const EVERY_INVOCATION_KIND = [
  "command",
  "hook",
  "mcp",
  "orchestration",
  "skill",
  "subagent",
  "tool",
];

const DECLARED_OUTPUT_BY_KIND: readonly (readonly [
  AgentComponentInvocationKind,
  string,
])[] = [
  ["tool", "none"],
  ["mcp", "none"],
  ["hook", "none"],
  ["orchestration", "none"],
  ["command", "none"],
  ["skill", "unclassified"],
  ["subagent", "by_component_key"],
];

function declaredOutputOf(rule: AgentComponentKindOutputRule): string {
  return rule.resolution === "by_kind" ? rule.declaration : "by_component_key";
}

describe("the kind table is exhaustive by construction", () => {
  it("declares exactly the seven invocation kinds and no others", () => {
    expect(Object.keys(AGENT_COMPONENT_KIND_OUTPUT_RULE).sort()).toEqual(
      [...EVERY_INVOCATION_KIND].sort()
    );
  });

  it.each(DECLARED_OUTPUT_BY_KIND)(
    "declares %s as %s",
    (kind, expectedDeclaration) => {
      expect(declaredOutputOf(AGENT_COMPONENT_KIND_OUTPUT_RULE[kind])).toBe(
        expectedDeclaration
      );
    }
  );

  it("adding a kind to the union fails tsc until it is classified", () => {
    type SyntheticallyWidenedKind =
      | AgentComponentInvocationKind
      | "synthetic_new_kind";

    // `@ts-expect-error` becomes unused and `pnpm typecheck` goes red — so the
    // @ts-expect-error — `synthetic_new_kind` is unclassified, which is the point.
    const widened: Record<
      SyntheticallyWidenedKind,
      AgentComponentKindOutputRule
    > = AGENT_COMPONENT_KIND_OUTPUT_RULE;

    expect(Object.keys(widened)).not.toContain("synthetic_new_kind");
  });
});

describe("kinds that enable rather than produce declare none", () => {
  it.each(["Read", "Glob", "Grep"])(
    "classifies the %s tool as none, not as a zero",
    (componentKey) => {
      expect(
        resolveAgentComponentOutputDeclaration({
          componentKind: "tool",
          componentKey,
        })
      ).toBe("none");
    }
  );
});

describe("subagents resolve by componentKey, not by kind", () => {
  it("gives two subagents in the same fixture different declarations", () => {
    const critic = resolveAgentComponentOutputDeclaration({
      componentKind: "subagent",
      componentKey: "review-soul",
    });
    const builder = resolveAgentComponentOutputDeclaration({
      componentKind: "subagent",
      componentKey: "design-engineer",
    });

    expect(critic).toBe("critique");
    expect(builder).toBe("production");
    expect(critic).not.toBe(builder);
  });

  it("classifies an explorer as none — a ruling, not an absence", () => {
    expect(
      resolveAgentComponentOutputDeclaration({
        componentKind: "subagent",
        componentKey: "code:pre-explorer",
      })
    ).toBe("none");
  });

  it("leaves an unclassified key distinguishable from a classified none", () => {
    const unclassified = resolveAgentComponentOutputDeclaration({
      componentKind: "subagent",
      componentKey: "nobody-has-classified-this-agent",
    });

    expect(unclassified).toBe("unclassified");
    expect(unclassified).not.toBe("none");
  });

  it("does not let a prototype key masquerade as a declaration", () => {
    expect(
      resolveAgentComponentOutputDeclaration({
        componentKind: "subagent",
        componentKey: "__proto__",
      })
    ).toBe("unclassified");
  });
});

describe("a kind this build does not know degrades, it does not throw", () => {
  it.each(["retired_kind_nobody_writes_anymore", "__proto__"])(
    "resolves the unrecognized kind %s as unclassified",
    (componentKind) => {
      expect(
        resolveAgentComponentOutputDeclaration({
          componentKind: componentKind as AgentComponentInvocationKind,
          componentKey: "anything",
        })
      ).toBe("unclassified");
    }
  );

  it("renders an unrecognized kind as unknown, never as a zero", () => {
    const value = resolveAgentComponentOutputValue({
      componentKind:
        "a_kind_from_a_newer_build" as AgentComponentInvocationKind,
      componentKey: "anything",
      measuredCount: 0,
    });

    expect(value).toEqual({ state: "unknown" });
  });
});

describe("no consumer can render a zero for a kind that declares none", () => {
  it.each([
    ["tool", "Read", "not_applicable"],
    ["hook", "PreToolUse", "not_applicable"],
    ["skill", "create-feat", "unknown"],
    ["subagent", "nobody-has-classified-this-agent", "unknown"],
  ])(
    "gives %s/%s the state %s and no number, even when the row carries 0",
    (componentKind, componentKey, expectedState) => {
      const value = resolveAgentComponentOutputValue({
        componentKind: componentKind as AgentComponentInvocationKind,
        componentKey,
        measuredCount: 0,
      });

      expect(value.state).toBe(expectedState);
      expect(Object.hasOwn(value, "value")).toBe(false);
      expect(Object.hasOwn(value, "family")).toBe(false);
    }
  );

  it("keeps a measured zero measured where the kind declares a family", () => {
    const value = resolveAgentComponentOutputValue({
      componentKind: "subagent",
      componentKey: "review-soul",
      measuredCount: 0,
    });

    expect(value).toEqual({
      state: "measured",
      family: "critique",
      value: 0,
    });
  });

  it.each([null, undefined])(
    "reports a declared family with no row value as not_measured (%s)",
    (measuredCount) => {
      const value = resolveAgentComponentOutputValue({
        componentKind: "subagent",
        componentKey: "design-engineer",
        measuredCount,
      });

      expect(value).toEqual({
        state: "not_measured",
        family: "production",
        absence: "not_reported",
      });
      expect(Object.hasOwn(value, "value")).toBe(false);
    }
  );

  it.each([-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53])(
    "refuses to publish the impossible count %s as measured",
    (measuredCount) => {
      const value = resolveAgentComponentOutputValue({
        componentKind: "subagent",
        componentKey: "design-engineer",
        measuredCount,
      });

      expect(value).toEqual({
        state: "not_measured",
        family: "production",
        absence: "unusable",
      });
    }
  );
});

describe("the declaration does not contradict the existing LOC/$ ruling", () => {
  const LOC_PER_DOLLAR_VERIFIABLE_KINDS_TODAY = Object.values(
    AgentComponentKind
  ).filter(isLocPerDollarVerifiableKind);

  it("still admits at least one LOC/$-verifiable kind, so the sweep is not vacuous", () => {
    expect(LOC_PER_DOLLAR_VERIFIABLE_KINDS_TODAY).not.toHaveLength(0);
  });

  it.each(LOC_PER_DOLLAR_VERIFIABLE_KINDS_TODAY)(
    "never declares the LOC/$-verifiable kind %s to have no output",
    (kind) => {
      if (!Object.hasOwn(AGENT_COMPONENT_KIND_OUTPUT_RULE, kind)) {
        expect(EVERY_INVOCATION_KIND).not.toContain(kind);
        return;
      }

      const rule =
        AGENT_COMPONENT_KIND_OUTPUT_RULE[kind as AgentComponentInvocationKind];
      if (rule.resolution === "by_kind") {
        expect(rule.declaration).not.toBe("none");
        return;
      }

      expect(
        Object.values(SUBAGENT_COMPONENT_OUTPUT_DECLARATION).filter(
          (family) => family === "production"
        )
      ).not.toHaveLength(0);
    }
  );
});

describe("the critique numerator reaches the key it is actually persisted as", () => {
  it.each([
    "code-review:code-review-worker",
    "code-review:code-review-worker-graph",
  ])("declares the persisted review worker %s as critique", (componentKey) => {
    expect(
      resolveAgentComponentOutputDeclaration({
        componentKind: "subagent",
        componentKey,
      })
    ).toBe("critique");
  });

  it("carries a confirmed-findings count through as a measured critique value", () => {
    expect(
      resolveAgentComponentOutputValue({
        componentKind: "subagent",
        componentKey: "code-review:code-review-worker",
        measuredCount: 3,
      })
    ).toEqual({ state: "measured", family: "critique", value: 3 });
  });
});

describe("a componentKey is folded before it is looked up", () => {
  it.each(["Review-Soul", "REVIEW-SOUL", "  review-soul  "])(
    "resolves the persisted spelling %s as critique, not unknown",
    (componentKey) => {
      expect(
        resolveAgentComponentOutputDeclaration({
          componentKind: "subagent",
          componentKey,
        })
      ).toBe("critique");
    }
  );
});

describe("both tables are built on a null prototype", () => {
  it.each([
    ["kind rule", AGENT_COMPONENT_KIND_OUTPUT_RULE],
    ["subagent declaration", SUBAGENT_COMPONENT_OUTPUT_DECLARATION],
  ])(
    "gives the %s table no inherited members a direct index read could hit",
    (_label, table) => {
      expect(Object.getPrototypeOf(table)).toBeNull();
      expect((table as Record<string, unknown>).constructor).toBeUndefined();
    }
  );
});
