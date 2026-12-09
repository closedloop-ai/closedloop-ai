import { NORMALIZER_CONTRACT_VERSION } from "@repo/api/src/definition-fingerprint";
import {
  type AgentComponentDetail,
  AgentComponentKind,
  ComponentResolvedState,
  type ComponentVersion,
} from "@repo/api/src/types/agent-component";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { AGENTS_DEFINITION_EMPTY_STATE_FEATURE_FLAG_KEY } from "../../../../shared/lib/feature-flags";
import { AppCoreStoryProviders } from "../../../../shared/storybook/decorators";
import type { AgentComponentsDataSource } from "../../../data-source/agent-components-data-source";
import { AgentComponentsDataSourceProvider } from "../../../data-source/provider";
import {
  DefinitionAbsenceReason,
  deriveDefinitionAbsence,
} from "../../../lib/definition-absence";
import { makeDetail } from "../agent-component-fixtures";
import { AgentDetail } from "../agent-detail";

const PRESERVED_COPY_CLAIM_RE = /last-known-good is preserved/;
const REVISION_SCOPED_RE = /has no captured definition\./;

const LEGACY_TITLE = "No definition captured";
const LEGACY_DESCRIPTION =
  "We haven't captured this component's definition yet.";

const NEVER_RECORDED = deriveDefinitionAbsence({
  resolvedState: ComponentResolvedState.Unresolved,
});
const INACCESSIBLE = deriveDefinitionAbsence({
  resolvedState: ComponentResolvedState.Inaccessible,
});
const RESOLVED_NO_BODY = deriveDefinitionAbsence({
  resolvedState: ComponentResolvedState.Resolved,
});
const INDETERMINATE = deriveDefinitionAbsence({ resolvedState: null });
const CAPTURED_EMPTY = deriveDefinitionAbsence(
  { resolvedState: ComponentResolvedState.Resolved },
  true
);

function makeBodylessSkill(
  resolvedState: AgentComponentDetail["resolvedState"],
  overrides: Partial<AgentComponentDetail> = {}
): AgentComponentDetail {
  return makeDetail({
    id: "skill::c22ccd46",
    slug: "skill::c22ccd46",
    name: "",
    kind: AgentComponentKind.Skill,
    source: "",
    invocations: 2,
    sessions: 1,
    properties: { path: "", format: "md" },
    prompt: null,
    versions: [],
    resolvedState,
    ...overrides,
  });
}

function revision(
  overrides: Partial<ComponentVersion> & { content: string }
): ComponentVersion {
  return {
    hash: "aaaaaaa0000",
    definitionHash: "def-hash-current",
    normalizerContractVersion: NORMALIZER_CONTRACT_VERSION,
    source: "",
    format: "md",
    createdAt: "2026-06-01T00:00:00.000Z",
    isCurrent: true,
    ...overrides,
  };
}

function testDetailSource(
  detail: AgentComponentDetail
): AgentComponentsDataSource {
  return {
    scope: "test-definition-absence",
    honorsDateWindow: false,
    list: () => Promise.reject(new Error("list unused in absence tests")),
    detail: () => Promise.resolve(detail),
  };
}

function Wrapper({
  children,
  dataSource,
  flagOn,
}: {
  children: ReactNode;
  dataSource: AgentComponentsDataSource;
  flagOn: boolean;
}) {
  return (
    <AppCoreStoryProviders
      enabledFlags={
        flagOn ? [AGENTS_DEFINITION_EMPTY_STATE_FEATURE_FLAG_KEY] : []
      }
    >
      <AgentComponentsDataSourceProvider dataSource={dataSource}>
        {children}
      </AgentComponentsDataSourceProvider>
    </AppCoreStoryProviders>
  );
}

function renderDetail(detail: AgentComponentDetail, flagOn: boolean) {
  render(
    <Wrapper dataSource={testDetailSource(detail)} flagOn={flagOn}>
      <AgentDetail backHref="/acme/agents" slug={detail.id} />
    </Wrapper>
  );
}

describe("AgentDetail Definition panel — absence reason (ISS-5500)", () => {
  it("says nothing was ever recorded for the ticket's orphan-only unresolved skill", async () => {
    renderDetail(makeBodylessSkill(ComponentResolvedState.Unresolved), true);

    expect(await screen.findByText(NEVER_RECORDED.title)).toBeInTheDocument();
    expect(screen.getByText(NEVER_RECORDED.description)).toBeInTheDocument();
    expect(screen.queryByText(INACCESSIBLE.title)).not.toBeInTheDocument();
    expect(screen.queryByText(LEGACY_DESCRIPTION)).not.toBeInTheDocument();
  });

  it("says the definition could not be loaded for an inaccessible component", async () => {
    renderDetail(makeBodylessSkill(ComponentResolvedState.Inaccessible), true);

    expect(await screen.findByText(INACCESSIBLE.title)).toBeInTheDocument();
    expect(screen.getByText(INACCESSIBLE.description)).toBeInTheDocument();
    expect(screen.queryByText(NEVER_RECORDED.title)).not.toBeInTheDocument();
    expect(
      screen.queryByText(NEVER_RECORDED.description)
    ).not.toBeInTheDocument();
  });

  it("does not claim a body was never recorded when the org says it holds one", async () => {
    renderDetail(makeBodylessSkill(ComponentResolvedState.Resolved), true);

    expect(await screen.findByText(RESOLVED_NO_BODY.title)).toBeInTheDocument();
    expect(screen.getByText(RESOLVED_NO_BODY.description)).toBeInTheDocument();
    expect(screen.queryByText(NEVER_RECORDED.title)).not.toBeInTheDocument();
  });

  it("calls a captured-but-blank revision empty, not a load failure", async () => {
    renderDetail(
      makeBodylessSkill(ComponentResolvedState.Resolved, {
        versions: [revision({ content: "" })],
      }),
      true
    );

    expect(await screen.findByText(CAPTURED_EMPTY.title)).toBeInTheDocument();
    expect(screen.getByText(CAPTURED_EMPTY.description)).toBeInTheDocument();
    expect(screen.queryByText(RESOLVED_NO_BODY.title)).not.toBeInTheDocument();
    expect(screen.queryByText(NEVER_RECORDED.title)).not.toBeInTheDocument();
  });

  it("does not treat a bare empty `prompt` with no revision as a captured body", async () => {
    renderDetail(
      makeBodylessSkill(ComponentResolvedState.Resolved, {
        prompt: "",
        versions: [],
      }),
      true
    );

    expect(await screen.findByText(RESOLVED_NO_BODY.title)).toBeInTheDocument();
    expect(screen.queryByText(CAPTURED_EMPTY.title)).not.toBeInTheDocument();
    expect(
      screen.queryByText(CAPTURED_EMPTY.description)
    ).not.toBeInTheDocument();
  });

  it("keeps the badge's story when a blank revision sits under an inaccessible state", async () => {
    renderDetail(
      makeBodylessSkill(ComponentResolvedState.Inaccessible, {
        versions: [revision({ content: "" })],
      }),
      true
    );

    expect(await screen.findByText(INACCESSIBLE.title)).toBeInTheDocument();
    expect(screen.queryByText(CAPTURED_EMPTY.title)).not.toBeInTheDocument();
  });

  it("keeps the badge's story when a blank revision sits under a missing state", async () => {
    renderDetail(
      makeBodylessSkill(ComponentResolvedState.Missing, {
        versions: [revision({ content: "" })],
      }),
      true
    );

    expect(await screen.findByText(INACCESSIBLE.title)).toBeInTheDocument();
    expect(screen.queryByText(CAPTURED_EMPTY.title)).not.toBeInTheDocument();
  });

  it("titles a multi-revision blank from the same model as a single-revision one", async () => {
    renderDetail(
      makeBodylessSkill(ComponentResolvedState.Resolved, {
        versions: [
          revision({ content: "" }),
          revision({
            content: "older body",
            createdAt: "2026-05-01T00:00:00.000Z",
            hash: "bbbbbbb1111",
            isCurrent: false,
          }),
        ],
      }),
      true
    );

    expect(await screen.findByText(CAPTURED_EMPTY.title)).toBeInTheDocument();
    expect(screen.getByText(REVISION_SCOPED_RE)).toBeInTheDocument();
    expect(screen.queryByText(LEGACY_TITLE)).not.toBeInTheDocument();
  });

  it("never promises a preserved copy on a panel showing none", async () => {
    renderDetail(makeBodylessSkill(ComponentResolvedState.Inaccessible), true);

    expect(await screen.findByText(INACCESSIBLE.title)).toBeInTheDocument();
    expect(INACCESSIBLE.description).not.toContain("last-known-good");
    expect(screen.queryByText(PRESERVED_COPY_CLAIM_RE)).not.toBeInTheDocument();
  });

  it("keeps the single legacy line for EVERY reason with the flag off", async () => {
    renderDetail(makeBodylessSkill(ComponentResolvedState.Unresolved), false);

    expect(await screen.findByText(LEGACY_TITLE)).toBeInTheDocument();
    expect(screen.getByText(LEGACY_DESCRIPTION)).toBeInTheDocument();
    expect(screen.queryByText(NEVER_RECORDED.title)).not.toBeInTheDocument();
  });

  it("keeps the legacy line with the flag off even for a resolved component", async () => {
    renderDetail(makeBodylessSkill(ComponentResolvedState.Resolved), false);

    expect(await screen.findByText(LEGACY_TITLE)).toBeInTheDocument();
    expect(screen.queryByText(RESOLVED_NO_BODY.title)).not.toBeInTheDocument();
  });

  it("keeps the legacy title on a multi-revision blank with the flag off", async () => {
    renderDetail(
      makeBodylessSkill(ComponentResolvedState.Resolved, {
        versions: [
          revision({ content: "" }),
          revision({
            content: "older body",
            createdAt: "2026-05-01T00:00:00.000Z",
            hash: "bbbbbbb1111",
            isCurrent: false,
          }),
        ],
      }),
      false
    );

    expect(await screen.findByText(LEGACY_TITLE)).toBeInTheDocument();
    expect(screen.getByText(REVISION_SCOPED_RE)).toBeInTheDocument();
    expect(screen.queryByText(CAPTURED_EMPTY.title)).not.toBeInTheDocument();
  });
});

describe("deriveDefinitionAbsence", () => {
  it("separates the reasons a reader can act on differently", () => {
    expect(NEVER_RECORDED.reason).toBe(DefinitionAbsenceReason.NeverRecorded);
    expect(INACCESSIBLE.reason).toBe(DefinitionAbsenceReason.Unavailable);
    expect(RESOLVED_NO_BODY.reason).toBe(DefinitionAbsenceReason.Unavailable);
    expect(CAPTURED_EMPTY.reason).toBe(DefinitionAbsenceReason.CapturedEmpty);
  });

  it("reports an unrecognized wire state as unavailable, never as never-recorded", () => {
    expect(INDETERMINATE.reason).toBe(DefinitionAbsenceReason.Unavailable);
    expect(INDETERMINATE.title).not.toBe(NEVER_RECORDED.title);
  });

  it("scopes the captured-empty carve-out to the resolved family", () => {
    for (const state of [
      ComponentResolvedState.Inaccessible,
      ComponentResolvedState.Missing,
      ComponentResolvedState.Unresolved,
    ]) {
      expect(
        deriveDefinitionAbsence({ resolvedState: state }, true).reason
      ).not.toBe(DefinitionAbsenceReason.CapturedEmpty);
    }
    expect(
      deriveDefinitionAbsence(
        { resolvedState: ComponentResolvedState.Resolved },
        true
      ).reason
    ).toBe(DefinitionAbsenceReason.CapturedEmpty);
  });

  it("treats a fingerprint refinement as part of the resolved family", () => {
    expect(
      deriveDefinitionAbsence(
        {
          normalizerContractVersion: NORMALIZER_CONTRACT_VERSION + 1,
          resolvedState: ComponentResolvedState.Resolved,
        },
        true
      ).reason
    ).toBe(DefinitionAbsenceReason.CapturedEmpty);
  });

  it("gives `missing` the same unavailable story as `inaccessible` without collapsing either into never-recorded", () => {
    const missing = deriveDefinitionAbsence({
      resolvedState: ComponentResolvedState.Missing,
    });
    expect(missing.reason).toBe(DefinitionAbsenceReason.Unavailable);
    expect(missing.title).not.toBe(NEVER_RECORDED.title);
  });

  it("renders every reason with copy no other reason produces", () => {
    const copies = [NEVER_RECORDED, INACCESSIBLE, CAPTURED_EMPTY].map(
      (c) => `${c.title}|${c.description}`
    );
    expect(new Set(copies).size).toBe(copies.length);
  });

  it("keeps em dashes out of customer-facing panel copy", () => {
    for (const copy of [NEVER_RECORDED, INACCESSIBLE, CAPTURED_EMPTY]) {
      expect(copy.title).not.toContain("—");
      expect(copy.description).not.toContain("—");
    }
  });

  it("does not instruct the reader to refresh", () => {
    for (const copy of [NEVER_RECORDED, INACCESSIBLE, CAPTURED_EMPTY]) {
      expect(copy.description.toLowerCase()).not.toContain("refresh");
    }
  });
});
