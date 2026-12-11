import {
  SourceAccessState,
  type SourceOccurrence,
  SourceOccurrenceType,
} from "@repo/api/src/types/agent-component";
import {
  AgentComponentInvocationAnchorKind,
  AgentComponentInvocationAttributionStatus,
  AgentComponentInvocationEvidenceClass,
  AgentComponentInvocationKind,
  type AgentComponentInvocationReadPage,
  AgentComponentInvocationRelationship,
} from "@repo/api/src/types/agent-component-invocation";
import { formatNumber } from "@repo/app/shared/lib/format-utils";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { AGENTS_PAGE_SIZE } from "../../../lib/agents-timeframe";
import { InvocationEvidenceList } from "../invocation-evidence-list";

const RE_ATTRIBUTION_EXCEPTIONS = /Attribution exceptions:/;

function invocationPage(
  overrides: Partial<AgentComponentInvocationReadPage> = {}
): AgentComponentInvocationReadPage {
  return {
    items: [
      {
        id: "invocation-1",
        externalInvocationId: "toolu_1",
        sessionId: "session-1",
        externalSessionId: "external-session-1",
        sourceSessionId: "external-session-1",
        externalAgentId: "agent-native-1",
        kind: AgentComponentInvocationKind.Skill,
        componentKey: "review",
        normalizedName: "review",
        relationship: AgentComponentInvocationRelationship.Associated,
        invokedAt: "2026-07-22T12:00:00.000Z",
        sequence: 3,
        anchor: {
          kind: AgentComponentInvocationAnchorKind.Event,
          eventId: "event-1",
        },
        providerInvocationId: "toolu_1",
        status: AgentComponentInvocationAttributionStatus.Matched,
        evidenceClass: AgentComponentInvocationEvidenceClass.TranscriptSnapshot,
        definitionVersionId: "definition-version-1",
        definitionHash: "exact-definition-hash",
        repositoryFullName: "context/repo-must-not-render",
        sourcePath: "/context/path-must-not-render",
        branchName: "feat/evidence",
      },
    ],
    total: 1,
    hasMore: false,
    unmatchedCount: 2,
    ambiguousCount: 1,
    ...overrides,
  };
}

function renderWithNavigation(children: ReactNode) {
  const navigation = createMemoryNavigation({
    initialPath: "/agents",
    orgSlug: "org-test",
  });
  return render(
    <NavigationProvider adapter={navigation.adapter}>
      {children}
    </NavigationProvider>
  );
}

describe("InvocationEvidenceList", () => {
  it("renders exact attribution fields and a file-plus-anchor session link", () => {
    renderWithNavigation(
      <InvocationEvidenceList
        getSessionHref={(sessionId) => `/sessions/${sessionId}`}
        page={invocationPage()}
      />
    );

    expect(screen.getByText("1 recorded")).toBeInTheDocument();
    expect(
      screen.getByText("Attribution exceptions: 2 unmatched · 1 ambiguous")
    ).toBeInTheDocument();
    expect(
      screen.getByText((content) => content.startsWith("Skill ·"))
    ).toBeInTheDocument();
    expect(screen.getByText("sha256:exact-defi…hash")).toHaveAttribute(
      "title",
      "exact-definition-hash"
    );
    expect(
      screen.getByRole("button", { name: "Copy hash" })
    ).toBeInTheDocument();
    expect(screen.queryByText("definition-version-1")).not.toBeInTheDocument();
    expect(screen.getByText("Matched")).toBeInTheDocument();
    expect(screen.getByText("Transcript snapshot")).toBeInTheDocument();
    expect(screen.getByText("feat/evidence")).toBeInTheDocument();

    const link = screen.getByRole("link", { name: "external-session-1" });
    const href = link.getAttribute("href") ?? "";
    const params = new URLSearchParams(href.split("?")[1]);
    expect(params.get("file")).toBe("subagent:agent-native-1");
    expect(params.get("invocationAnchor")).toContain("toolu_1");
  });

  it("renders the shared DS empty state when no evidence rows are recorded", () => {
    renderWithNavigation(
      <InvocationEvidenceList
        page={invocationPage({ items: [], total: 0, hasMore: false })}
      />
    );

    expect(screen.getByText("No evidence recorded")).toBeInTheDocument();
    expect(
      screen.getByText(
        "No exact invocation evidence has been recorded for this component yet."
      )
    ).toBeInTheDocument();
    expect(screen.queryByText("0 recorded")).toBeNull();
    expect(screen.queryByText(RE_ATTRIBUTION_EXCEPTIONS)).toBeNull();
  });

  it("does not present session context as genuine transcript-snapshot provenance", () => {
    const { container } = renderWithNavigation(
      <InvocationEvidenceList page={invocationPage()} />
    );
    expect(screen.getByText("Not captured")).toBeInTheDocument();
    expect(container).not.toHaveTextContent("context/repo-must-not-render");
    expect(container).not.toHaveTextContent("/context/path-must-not-render");
  });

  it("emphasizes unmatched attribution as a warning", () => {
    const page = invocationPage();
    const item = page.items[0];
    if (!item) {
      throw new Error("missing invocation fixture");
    }
    page.items = [
      {
        ...item,
        status: AgentComponentInvocationAttributionStatus.Unmatched,
      },
    ];

    renderWithNavigation(<InvocationEvidenceList page={page} />);

    expect(screen.getByText("Unmatched")).toHaveClass("bg-warning/14");
  });

  it("uses the file-aligned Claude subagent id without replacing provider identity", () => {
    const page = invocationPage();
    const item = page.items[0];
    if (!item) {
      throw new Error("missing invocation fixture");
    }
    page.items = [
      {
        ...item,
        externalInvocationId: "subagent:agent-provider-1",
        externalAgentId: "provider-1",
        kind: AgentComponentInvocationKind.Subagent,
        componentKey: "reviewer",
        relationship: AgentComponentInvocationRelationship.Direct,
        anchor: {
          kind: AgentComponentInvocationAnchorKind.Agent,
          agentId: "session-1-parser-sub-agent-provider-1",
          transcriptFileId: "agent-provider-1",
        },
      },
    ];

    renderWithNavigation(
      <InvocationEvidenceList
        getSessionHref={(sessionId) => `/sessions/${sessionId}`}
        page={page}
      />
    );

    const link = screen.getByRole("link", { name: "external-session-1" });
    const href = link.getAttribute("href") ?? "";
    const params = new URLSearchParams(href.split("?")[1]);
    expect(params.get("file")).toBe("subagent:agent-provider-1");
    expect(params.get("invocationAnchor")).toContain(
      '"externalAgentId":"provider-1"'
    );
  });

  it("labels every source-occurrence type explicitly instead of defaulting new kinds to 'Pack source' (FEA-3982)", () => {
    const baseOccurrence: SourceOccurrence = {
      occurrenceType: SourceOccurrenceType.Local,
      accessState: SourceAccessState.Accessible,
      repoFullName: null,
      repoPath: null,
      repoCommit: null,
      computeTargetId: null,
      localPath: null,
      packId: null,
      firstSeenAt: "2026-07-22T12:00:00.000Z",
      lastSeenAt: "2026-07-22T12:00:00.000Z",
    };
    const cases: { occurrence: SourceOccurrence; label: string }[] = [
      {
        occurrence: {
          ...baseOccurrence,
          occurrenceType: SourceOccurrenceType.StaticFile,
          localPath: "/repo/.claude/skills/review.md",
        },
        label: "Static file · .claude/skills/review.md",
      },
      {
        occurrence: {
          ...baseOccurrence,
          occurrenceType: SourceOccurrenceType.Distributed,
          packId: "dist-pack-1",
        },
        label: "Distributed · dist-pack-1",
      },
      {
        occurrence: {
          ...baseOccurrence,
          occurrenceType: SourceOccurrenceType.BuiltinClaude,
        },
        label: "Built-in (Claude)",
      },
      {
        occurrence: {
          ...baseOccurrence,
          occurrenceType: SourceOccurrenceType.BuiltinCodex,
        },
        label: "Built-in (Codex)",
      },
    ];

    for (const { occurrence, label } of cases) {
      const page = invocationPage();
      const item = page.items[0];
      if (!item) {
        throw new Error("missing invocation fixture");
      }
      page.items = [{ ...item, sourceOccurrence: occurrence }];

      const { unmount } = renderWithNavigation(
        <InvocationEvidenceList page={page} />
      );
      expect(screen.getByText(label)).toBeInTheDocument();
      expect(screen.queryByText("Pack source")).not.toBeInTheDocument();
      unmount();
    }
  });

  describe("machine-path disclosure (ISS-4805)", () => {
    const occurrence = (
      overrides: Partial<SourceOccurrence>
    ): SourceOccurrence => ({
      occurrenceType: SourceOccurrenceType.Local,
      accessState: SourceAccessState.Accessible,
      repoFullName: null,
      repoPath: null,
      repoCommit: null,
      computeTargetId: null,
      localPath: null,
      packId: null,
      firstSeenAt: "2026-07-22T12:00:00.000Z",
      lastSeenAt: "2026-07-22T12:00:00.000Z",
      ...overrides,
    });

    const renderOccurrence = (source: SourceOccurrence) => {
      const page = invocationPage();
      const item = page.items[0];
      if (!item) {
        throw new Error("missing invocation fixture");
      }
      page.items = [{ ...item, sourceOccurrence: source }];
      return renderWithNavigation(<InvocationEvidenceList page={page} />);
    };

    it("publishes only the portable tail of a local occurrence's path", () => {
      renderOccurrence(
        occurrence({
          computeTargetId: "target-1",
          localPath: "/Users/someone/Code/proj/.claude/skills/foo/SKILL.md",
        })
      );

      expect(
        screen.getByText("target-1 · .claude/skills/foo/SKILL.md")
      ).toBeInTheDocument();
      expect(screen.queryByText(RE_MACHINE_ROOTED_PATH)).toBeNull();
    });

    it("omits a path with no portable part rather than printing it raw", () => {
      renderOccurrence(
        occurrence({
          computeTargetId: "target-1",
          localPath: "/Users/someone/scratch/notes.md",
        })
      );

      expect(screen.getByText("target-1")).toBeInTheDocument();
      expect(screen.queryByText(RE_MACHINE_ROOTED_PATH)).toBeNull();
    });

    it("falls back to the bare label when a static file has no portable path", () => {
      renderOccurrence(
        occurrence({
          occurrenceType: SourceOccurrenceType.StaticFile,
          localPath: "/Users/someone/scratch/notes.md",
        })
      );

      expect(screen.getByText("Static file")).toBeInTheDocument();
      expect(screen.queryByText(RE_MACHINE_ROOTED_PATH)).toBeNull();
    });
  });
});

const RE_MACHINE_ROOTED_PATH = /(^|\s)(\/Users\/|\/home\/|~\/|[A-Za-z]:\\)/;

const RE_FLOOR_MARKED_TOTAL = /Showing [\d,]+ of [\d,]+\+ invocations/;

const RE_ANY_EVIDENCE_NOTICE = /Showing [\d,]+ of /;

const RE_TOTAL_BELOW_RENDERED = /Showing 10 of 4 invocations/;

const EXACT_INVOCATION_TOTAL = 1218;

const RE_REVIVED_INVOCATION = /^revived-invocation-\d+$/;

const RE_STATS_STRIP = /^([\d,]+\+?) recorded$/;
const RE_CAPTION_TOTAL = /^Showing [\d,]+ of ([\d,]+\+?) invocations$/;

function renderedPopulationClaims(): {
  strip: string | undefined;
  caption: string | undefined | null;
} {
  const strip = screen.getByText(RE_STATS_STRIP).textContent ?? "";
  const caption = screen.queryByText(RE_CAPTION_TOTAL)?.textContent;
  return {
    strip: RE_STATS_STRIP.exec(strip)?.[1],
    caption: caption === undefined ? null : RE_CAPTION_TOTAL.exec(caption)?.[1],
  };
}

describe("InvocationEvidenceList truncation caption (ISS-5520)", () => {
  function cappedPage(
    delivered: number,
    total: number
  ): AgentComponentInvocationReadPage {
    const base = invocationPage();
    const item = base.items[0];
    if (!item) {
      throw new Error("missing invocation fixture");
    }
    return {
      ...base,
      items: Array.from({ length: delivered }, (_, index) => ({
        ...item,
        id: `invocation-${index + 1}`,
        externalInvocationId: `toolu_${index + 1}`,
        sequence: index + 1,
      })),
      total,
      hasMore: total > delivered,
    };
  }

  it("states the exact total when the row read was capped but the count was not", () => {
    renderWithNavigation(
      <InvocationEvidenceList
        page={cappedPage(AGENTS_PAGE_SIZE + 10, EXACT_INVOCATION_TOTAL)}
      />
    );

    expect(
      screen.getByText(
        `Showing ${formatNumber(AGENTS_PAGE_SIZE)} of ${formatNumber(EXACT_INVOCATION_TOTAL)} invocations`
      )
    ).toBeInTheDocument();
    expect(screen.queryByText(RE_FLOOR_MARKED_TOTAL)).toBeNull();
    const claims = renderedPopulationClaims();
    expect(claims.strip).toBe(formatNumber(EXACT_INVOCATION_TOTAL));
    expect(claims.caption).toBe(claims.strip);
  });

  it("does not call a count exact when the delivered rows already exceed it", () => {
    const delivered = AGENTS_PAGE_SIZE + 10;
    const racyCount = AGENTS_PAGE_SIZE + 5;
    renderWithNavigation(
      <InvocationEvidenceList page={cappedPage(delivered, racyCount)} />
    );

    expect(
      screen.queryByText(
        `Showing ${formatNumber(AGENTS_PAGE_SIZE)} of ${formatNumber(racyCount)} invocations`
      )
    ).toBeNull();
    expect(
      screen.getByText(
        `Showing ${formatNumber(AGENTS_PAGE_SIZE)} of ${formatNumber(delivered)}+ invocations`
      )
    ).toBeInTheDocument();
    const claims = renderedPopulationClaims();
    expect(claims.strip).toBe(`${formatNumber(delivered)}+`);
    expect(claims.caption).toBe(claims.strip);
  });

  it("says nothing when every invocation is already on screen", () => {
    renderWithNavigation(<InvocationEvidenceList page={cappedPage(3, 3)} />);

    expect(screen.queryByText(RE_ANY_EVIDENCE_NOTICE)).toBeNull();
    const claims = renderedPopulationClaims();
    expect(claims.caption).toBeNull();
    expect(claims.strip).toBe("3");
  });

  it("sorts a payload whose dates the web client already revived into Date objects", () => {
    const revived = cappedPage(2, 2);
    const page = {
      ...revived,
      items: revived.items.map((item, index) => ({
        ...item,
        invokedAt: new Date(
          Date.UTC(2026, 6, 22, 12) + index * 60_000
        ) as unknown as string,
        normalizedName: `revived-invocation-${index}`,
      })),
    };

    renderWithNavigation(<InvocationEvidenceList page={page} />);

    const names = screen
      .getAllByText(RE_REVIVED_INVOCATION)
      .map((node) => node.textContent);
    expect(names).toEqual(["revived-invocation-1", "revived-invocation-0"]);
  });

  it("falls back to a floor when the count arrives below the rows beside it", () => {
    renderWithNavigation(<InvocationEvidenceList page={cappedPage(10, 4)} />);

    expect(
      screen.getByText("Showing 10 of 10+ invocations")
    ).toBeInTheDocument();
    expect(screen.queryByText(RE_TOTAL_BELOW_RENDERED)).toBeNull();
    expect(screen.queryByText("4 recorded")).toBeNull();
    const claims = renderedPopulationClaims();
    expect(claims.strip).toBe("10+");
    expect(claims.caption).toBe(claims.strip);
  });
  it("labels an OTel-attributed row with the wording the sandbox trace inspector already ships", () => {
    const page = invocationPage();
    page.items[0].evidenceClass =
      AgentComponentInvocationEvidenceClass.OtelCounter;

    renderWithNavigation(<InvocationEvidenceList page={page} />);

    expect(screen.getByText("OTel counter")).toBeInTheDocument();
  });
});
