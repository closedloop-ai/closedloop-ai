import type * as SessionMock from "@repo/app/agents/components/sessions/web-master-legacy-preview/mock";
import type { SessionRow } from "@repo/app/agents/components/sessions/web-master-legacy-preview/mock";
import type { ArtifactListColumnExtension } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-shells";
import {
  ArtifactKind,
  ArtifactStatus,
  type GenericArtifact,
} from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import { columnsForKind } from "@repo/app/shell/v2/components/web-master-preview/components/specialized-artifact-columns";
import { artifactsForKind } from "@repo/app/shell/v2/components/web-master-preview/components/specialized-artifact-fixtures";
import { TooltipProvider } from "@repo/design-system/components/ui/tooltip";
import {
  ColumnAlignment,
  ColumnFieldKind,
} from "@repo/design-system/lib/column-registry";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const sessionState = vi.hoisted(() => ({
  rows: [] as SessionRow[],
}));

vi.mock(
  "@repo/app/agents/components/sessions/web-master-legacy-preview/mock",
  async (importOriginal) => {
    const original = await importOriginal<typeof SessionMock>();
    sessionState.rows.push(...original.sessionRows);
    return { ...original, sessionRows: sessionState.rows };
  }
);

const AUTONOMY_TITLE_PATTERN = /Autonomy score/;
const SLUG_LENGTH_ONE = "A";
const SLUG_LENGTH_TWO = "AB";
const SLUG_LENGTH_THREE = "ABC";

function makeArtifact(overrides: Partial<GenericArtifact>): GenericArtifact {
  return {
    activityCount: 0,
    aiSpend: 0,
    collaborators: [],
    createdAgoDays: 1,
    currentVersion: "1",
    id: "artifact-id",
    kind: ArtifactKind.Issue,
    outcomeScore: 0,
    owner: "Owner",
    ownerInitials: "O",
    project: null,
    relationshipCount: 0,
    repository: null,
    slug: "ART-1",
    status: ArtifactStatus.Active,
    summary: "",
    tags: [],
    timeToReadyMinutes: 0,
    title: "Title",
    updated: "now",
    updatedAgoMinutes: 1,
    ...overrides,
  };
}

function sessionArtifact(id: string): GenericArtifact {
  const found = artifactsForKind("sessions").find(
    (artifact) => artifact.id === id
  );
  if (!found) {
    throw new Error(`missing session fixture ${id}`);
  }
  return found;
}

function column(
  kind: Parameters<typeof columnsForKind>[0],
  id: string
): ArtifactListColumnExtension {
  const found = columnsForKind(kind).find((candidate) => candidate.id === id);
  if (!found) {
    throw new Error(`missing column ${id}`);
  }
  return found;
}

function cell(
  target: ArtifactListColumnExtension,
  artifact: GenericArtifact
): HTMLElement {
  const view = render(
    <TooltipProvider>{target.renderCell?.(artifact)}</TooltipProvider>
  );
  return view.container;
}

function filterValuesOf(
  target: ArtifactListColumnExtension,
  artifact: GenericArtifact
) {
  return target.filterValues?.(artifact);
}

afterEach(cleanup);

describe("columnsForKind column sets", () => {
  it.each([
    [
      "sessions",
      [
        "harness",
        "model",
        "autonomy",
        "related-branches",
        "duration",
        "api-cost",
        "estimated-subscription-cost",
        "total-estimated-cost",
      ],
    ],
    ["documents", ["document-type", "approval"]],
    ["issues", ["priority", "dependencies"]],
    ["issues-v2", ["priority", "dependencies"]],
    ["agents", ["harness", "model"]],
    ["prototypes", ["branch", "preview"]],
  ] as const)("returns the %s column ids in order", (kind, ids) => {
    expect(columnsForKind(kind).map((candidate) => candidate.id)).toEqual(ids);
  });
});

describe("sessions columns", () => {
  const known = sessionArtifact("ses_9f31");
  const unknown = makeArtifact({ id: "ses_missing" });

  it("labels the harness from the session row and falls back to the first row's harness", () => {
    const harness = column("sessions", "harness");
    expect(filterValuesOf(harness, known)).toEqual(["Claude"]);
    expect(filterValuesOf(harness, sessionArtifact("ses_8c7a"))).toEqual([
      "Codex",
    ]);
    expect(filterValuesOf(harness, unknown)).toEqual(["Claude"]);
    expect(harness.kind).toBe(ColumnFieldKind.Choice);
  });

  it("shows the model and an em dash when the artifact has no session row", () => {
    const model = column("sessions", "model");
    expect(filterValuesOf(model, known)).toEqual(["claude-opus-4-8"]);
    expect(filterValuesOf(model, unknown)).toEqual(["—"]);
  });

  it("formats duration, sorts on the label, and refuses grouping", () => {
    const duration = column("sessions", "duration");
    expect(filterValuesOf(duration, known)).toEqual(["2h 17m"]);
    expect(filterValuesOf(duration, unknown)).toEqual(["0s"]);
    expect(duration.sortValue?.(known)).toBe("2h 17m");
    expect(duration.kind).toBe(ColumnFieldKind.Text);
    expect(duration.groupable).toBe(false);
    expect(duration.groupValue).toBeUndefined();
  });

  it("derives cost columns from the session row and zero for unknown artifacts", () => {
    const api = column("sessions", "api-cost");
    const subscription = column("sessions", "estimated-subscription-cost");
    const total = column("sessions", "total-estimated-cost");
    expect(api.sortValue?.(known)).toBe(12.48);
    expect(subscription.sortValue?.(known)).toBe(21.35);
    expect(total.sortValue?.(known)).toBeCloseTo(33.83, 10);
    expect(total.filterRange?.(known)).toBeCloseTo(33.83, 10);
    expect(total.sortValue?.(unknown)).toBe(0);
    expect(cell(api, known).textContent).toBe("$12.48");
  });

  it("renders currency with two decimals and unknown artifacts as $0.00", () => {
    const total = column("sessions", "total-estimated-cost");
    expect(cell(total, known).textContent).toBe("$33.83");
    cleanup();
    expect(cell(total, unknown).textContent).toBe("$0.00");
  });

  it("describes cost columns as start-aligned, ungroupable numbers with a tooltip only on the total", () => {
    for (const id of [
      "api-cost",
      "estimated-subscription-cost",
      "total-estimated-cost",
    ]) {
      const money = column("sessions", id);
      expect(money.kind).toBe(ColumnFieldKind.Number);
      expect(money.align).toBe(ColumnAlignment.Start);
      expect(money.groupable).toBe(false);
      expect(money.filterable).toBe(true);
      expect(money.sortable).toBe(true);
    }
    expect(column("sessions", "api-cost").tooltip).toBeUndefined();
    expect(column("sessions", "total-estimated-cost").tooltip).toBe(
      "Known API costs plus estimated subscription costs."
    );
  });

  it("maps autonomy scores to tier labels and unknown or null scores to Unavailable", () => {
    const autonomy = column("sessions", "autonomy");
    expect(autonomy.groupValue?.(known)).toBe("High");
    expect(autonomy.groupValue?.(sessionArtifact("ses_6d55"))).toBe("Medium");
    expect(autonomy.groupValue?.(sessionArtifact("ses_2b64"))).toBe("Low");
    expect(autonomy.groupValue?.(sessionArtifact("ses_3f27"))).toBe(
      "Unavailable"
    );
    expect(autonomy.groupValue?.(unknown)).toBe("Unavailable");
    expect(filterValuesOf(autonomy, known)).toEqual(["High"]);
  });

  it("sorts autonomy by score with -1 for missing scores", () => {
    const autonomy = column("sessions", "autonomy");
    expect(autonomy.sortValue?.(known)).toBe(84);
    expect(autonomy.sortValue?.(sessionArtifact("ses_3f27"))).toBe(-1);
    expect(autonomy.sortValue?.(unknown)).toBe(-1);
  });

  it("renders the autonomy tier chip with its score title, or no chip when the score is missing", () => {
    const autonomy = column("sessions", "autonomy");
    const chip = cell(autonomy, known);
    expect(chip.textContent).toBe("High");
    expect(screen.getByTitle("Autonomy score 84 of 100")).toBeTruthy();
    cleanup();
    const empty = cell(autonomy, sessionArtifact("ses_3f27"));
    expect(empty.textContent).not.toContain("High");
    expect(screen.queryByTitle(AUTONOMY_TITLE_PATTERN)).toBeNull();
  });

  it("lists primary, pull-request-matched, and extra branches for related branches", () => {
    const related = column("sessions", "related-branches");
    expect(filterValuesOf(related, known)).toEqual([
      "fix/desktop-session-transcript",
      "agent/repo-overrides-workspace-config",
      "fix/session-cost-rounding",
    ]);
    expect(related.groupValue?.(known)).toBe("fix/desktop-session-transcript");
    expect(related.sortValue?.(known)).toBe(
      "fix/desktop-session-transcript agent/repo-overrides-workspace-config fix/session-cost-rounding"
    );
  });

  it("falls back to the branch matched by pull request number when the session has no branch", () => {
    const related = column("sessions", "related-branches");
    const noBranch = sessionArtifact("ses_6d55");
    expect(filterValuesOf(related, noBranch)).toEqual([
      "agent/saml-sso-implementation",
    ]);
  });

  it("returns no references, a None group, and an em dash for unknown artifacts", () => {
    const related = column("sessions", "related-branches");
    const unknown = makeArtifact({ id: "ses_missing" });
    expect(filterValuesOf(related, unknown)).toEqual([]);
    expect(related.groupValue?.(unknown)).toBe("None");
    expect(related.sortValue?.(unknown)).toBe("");
    expect(cell(related, unknown).textContent).toBe("—");
  });

  it("renders linked branch references with their BR slug and an href into the branches preview", () => {
    const related = column("sessions", "related-branches");
    cell(related, sessionArtifact("ses_8c7a"));
    const link = screen.getByRole("link");
    expect(link.getAttribute("href")).toBe(
      "/p/web-master/branches/br_1281?tab=artifact"
    );
    expect(link.textContent).toBe("BR-1281");
  });
});

describe("documents columns", () => {
  it("defaults document type to PRD for DOC-184 and Product brief otherwise", () => {
    const type = column("documents", "document-type");
    expect(filterValuesOf(type, makeArtifact({ slug: "DOC-184" }))).toEqual([
      "PRD",
    ]);
    expect(filterValuesOf(type, makeArtifact({ slug: "DOC-1" }))).toEqual([
      "Product brief",
    ]);
  });

  it("prefers a non-empty string creation value over the default", () => {
    const type = column("documents", "document-type");
    expect(
      filterValuesOf(
        type,
        makeArtifact({
          creationValues: { "document-type": "RFC" },
          slug: "DOC-184",
        })
      )
    ).toEqual(["RFC"]);
  });

  it("ignores empty and non-string creation values", () => {
    const type = column("documents", "document-type");
    expect(
      filterValuesOf(
        type,
        makeArtifact({ creationValues: { "document-type": "" }, slug: "DOC-1" })
      )
    ).toEqual(["Product brief"]);
    expect(
      filterValuesOf(
        type,
        makeArtifact({ creationValues: { "document-type": 7 }, slug: "DOC-1" })
      )
    ).toEqual(["Product brief"]);
  });

  it("derives approval from status unless a creation value overrides it", () => {
    const approval = column("documents", "approval");
    expect(
      filterValuesOf(
        approval,
        makeArtifact({ status: ArtifactStatus.Approved })
      )
    ).toEqual(["Approved"]);
    expect(
      filterValuesOf(
        approval,
        makeArtifact({ status: ArtifactStatus.InReview })
      )
    ).toEqual(["Complete"]);
    expect(
      filterValuesOf(
        approval,
        makeArtifact({
          creationValues: { approval: "Pending" },
          status: ArtifactStatus.Approved,
        })
      )
    ).toEqual(["Pending"]);
  });
});

describe.each(["issues", "issues-v2"] as const)("%s columns", (kind) => {
  it("defaults priority to P0 for FEA-2481 and P1 otherwise", () => {
    const priority = column(kind, "priority");
    expect(
      filterValuesOf(priority, makeArtifact({ slug: "FEA-2481" }))
    ).toEqual(["P0"]);
    expect(filterValuesOf(priority, makeArtifact({ slug: "FEA-1" }))).toEqual([
      "P1",
    ]);
  });

  it("shows the relationship count as a groupable custom text column", () => {
    const dependencies = column(kind, "dependencies");
    expect(
      filterValuesOf(dependencies, makeArtifact({ relationshipCount: 5 }))
    ).toEqual(["5"]);
    expect(dependencies.kind).toBe(ColumnFieldKind.Custom);
    expect(dependencies.groupable).toBe(true);
  });
});

describe("agents columns", () => {
  it("alternates harness and model on the parity of the slug length modulo three", () => {
    const harness = column("agents", "harness");
    const model = column("agents", "model");
    const odd = makeArtifact({ slug: SLUG_LENGTH_ONE });
    expect(filterValuesOf(harness, odd)).toEqual(["Codex"]);
    expect(filterValuesOf(model, odd)).toEqual(["gpt-5.5"]);
    for (const slug of [SLUG_LENGTH_TWO, SLUG_LENGTH_THREE]) {
      const even = makeArtifact({ slug });
      expect(filterValuesOf(harness, even)).toEqual(["Claude"]);
      expect(filterValuesOf(model, even)).toEqual(["claude-opus-4-8"]);
    }
  });
});

describe("prototypes columns", () => {
  it("numbers the branch by slug-length index plus one", () => {
    const branch = column("prototypes", "branch");
    expect(
      filterValuesOf(branch, makeArtifact({ slug: SLUG_LENGTH_ONE }))
    ).toEqual(["prototype/concept-2"]);
    expect(
      filterValuesOf(branch, makeArtifact({ slug: SLUG_LENGTH_THREE }))
    ).toEqual(["prototype/concept-1"]);
    expect(branch.kind).toBe(ColumnFieldKind.Reference);
  });

  it("renders the preview as an info chip and other text columns as truncating spans", () => {
    const preview = cell(column("prototypes", "preview"), makeArtifact({}));
    expect(preview.textContent).toBe("Available");
    expect(preview.querySelector("span.truncate")).toBeNull();
    cleanup();
    const branch = cell(column("prototypes", "branch"), makeArtifact({}));
    expect(branch.querySelector("span.truncate")?.textContent).toBe(
      "prototype/concept-3"
    );
  });

  it("groups by the displayed value when groupable and sorts by it", () => {
    const branch = column("prototypes", "branch");
    const artifact = makeArtifact({ slug: SLUG_LENGTH_ONE });
    expect(branch.groupValue?.(artifact)).toBe("prototype/concept-2");
    expect(branch.sortValue?.(artifact)).toBe("prototype/concept-2");
  });
});

describe("related branches with synthetic session rows", () => {
  const template = sessionState.rows[0] as SessionRow;
  let originalRows: SessionRow[] = [];

  function useRows(rows: SessionRow[]) {
    originalRows = sessionState.rows.splice(0, sessionState.rows.length);
    sessionState.rows.push(...rows);
  }

  afterEach(() => {
    sessionState.rows.splice(0, sessionState.rows.length, ...originalRows);
    originalRows = [];
  });

  function syntheticRow(overrides: Partial<SessionRow>): SessionRow {
    return {
      ...template,
      branch: null,
      extraBranches: [],
      id: "ses_synthetic",
      prNumber: null,
      ...overrides,
    };
  }

  it("deduplicates repeated branch names and drops empty ones", () => {
    useRows([
      syntheticRow({
        branch: "feature/a",
        extraBranches: ["feature/a", "", "feature/b"],
      }),
    ]);
    const related = column("sessions", "related-branches");
    const artifact = makeArtifact({ id: "ses_synthetic" });
    expect(filterValuesOf(related, artifact)).toEqual([
      "feature/a",
      "feature/b",
    ]);
  });

  it("does not attach the pull-request branch to non-primary entries", () => {
    useRows([
      syntheticRow({
        branch: "feature/unmatched-primary",
        extraBranches: ["feature/unmatched-extra"],
        prNumber: 1284,
      }),
    ]);
    const related = column("sessions", "related-branches");
    const artifact = makeArtifact({ id: "ses_synthetic" });
    cell(related, artifact);
    const links = screen.getAllByRole("link");
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "/p/web-master/branches/br_1284?tab=artifact",
    ]);
  });

  it("uses the branch name as the slug and renders no link when no branch row matches", () => {
    useRows([syntheticRow({ branch: "feature/orphan", prNumber: null })]);
    const related = column("sessions", "related-branches");
    const artifact = makeArtifact({ id: "ses_synthetic" });
    cell(related, artifact);
    expect(screen.getAllByText("feature/orphan")).toHaveLength(2);
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("ignores a null pull request number when matching branch rows", () => {
    useRows([syntheticRow({ branch: null, prNumber: null })]);
    const related = column("sessions", "related-branches");
    const artifact = makeArtifact({ id: "ses_synthetic" });
    expect(filterValuesOf(related, artifact)).toEqual([]);
  });
});
