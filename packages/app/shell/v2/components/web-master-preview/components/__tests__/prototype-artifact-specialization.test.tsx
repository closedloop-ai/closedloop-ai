import {
  ArtifactKind,
  ArtifactStatus,
  type GenericArtifact,
} from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import { prototypes } from "@repo/app/shell/v2/components/prototypes-preview/mock";
import { PrototypeStatus } from "@repo/app/shell/v2/components/prototypes-preview/prototype-status";
import {
  buildPrototypeSummaryMetrics,
  NO_PROTOTYPE_VALUE,
  PrototypeArtifactCanvas,
  prototypeArtifacts,
  prototypeColumns,
  prototypeContributionTrace,
  prototypeDetails,
  prototypeRecord,
  prototypeStatusForArtifact,
  UNKNOWN_PROTOTYPE_VALUE,
} from "@repo/app/shell/v2/components/web-master-preview/components/prototype-artifact-specialization";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const detailState = vi.hoisted(() => ({
  props: null as null | { prototype: { id: string; status: string } },
}));

vi.mock(
  "@repo/app/shell/v2/components/prototypes-preview/components/prototype-detail",
  () => ({
    PrototypeDetail: (props: { prototype: { id: string; status: string } }) => {
      detailState.props = props;
      return <div data-testid="detail" />;
    },
  })
);

const BRANCHES = "branches-v2";
const OPEN_PREVIEW_PATTERN = /Open preview/;

beforeEach(() => {
  detailState.props = null;
});

function known(id: string): GenericArtifact {
  const found = prototypeArtifacts.find((artifact) => artifact.id === id);
  if (!found) {
    throw new Error(`missing fixture ${id}`);
  }
  return found;
}

function orphan(overrides: Partial<GenericArtifact> = {}): GenericArtifact {
  return {
    ...known(BRANCHES),
    id: "no-such-prototype",
    ...overrides,
  };
}

function column(id: string) {
  const found = prototypeColumns.find((candidate) => candidate.id === id);
  if (!found) {
    throw new Error(`missing column ${id}`);
  }
  return found;
}

function renderNode(node: ReactNode) {
  render(<div>{node}</div>);
}

describe("prototype artifact mapping", () => {
  it("maps each prototype status to its artifact status and score", () => {
    const byStatus = (status: string) =>
      prototypes.find((row) => row.status === status)?.id ?? "";
    const handedOff = known(byStatus(PrototypeStatus.HandedOff));
    const ready = known(byStatus(PrototypeStatus.ReadyForReview));
    const inProgress = known(byStatus(PrototypeStatus.InProgress));
    const draft = known(byStatus(PrototypeStatus.Draft));
    expect([
      handedOff.status,
      ready.status,
      inProgress.status,
      draft.status,
    ]).toEqual([
      ArtifactStatus.Completed,
      ArtifactStatus.InReview,
      ArtifactStatus.Active,
      ArtifactStatus.Draft,
    ]);
    expect([
      handedOff.outcomeScore,
      ready.outcomeScore,
      inProgress.outcomeScore,
      draft.outcomeScore,
    ]).toEqual([94, 86, 72, 48]);
  });

  it("derives ages so the freshest row is 12 minutes old", () => {
    const freshest = Math.max(...prototypes.map((row) => row.updatedAt));
    const row = prototypes.find(
      (candidate) => candidate.updatedAt === freshest
    );
    expect(known(row?.id ?? "").updatedAgoMinutes).toBe(12);
  });

  it("returns null record and status for unknown artifact or unmapped status", () => {
    expect(prototypeRecord(orphan())).toBeNull();
    expect(prototypeRecord(known(BRANCHES))?.id).toBe(BRANCHES);
    expect(
      prototypeStatusForArtifact(orphan({ status: ArtifactStatus.Failed }))
    ).toBeNull();
    expect(prototypeStatusForArtifact(known(BRANCHES))).toBe(
      PrototypeStatus.ReadyForReview
    );
  });
});

describe("buildPrototypeSummaryMetrics", () => {
  it("sums count, versions, comments and ready-for-review", () => {
    const metrics = buildPrototypeSummaryMetrics(prototypeArtifacts);
    const versions = prototypes.reduce((sum, row) => sum + row.version, 0);
    const comments = prototypes.reduce((sum, row) => sum + row.openComments, 0);
    const ready = prototypes.filter(
      (row) => row.status === PrototypeStatus.ReadyForReview
    ).length;
    expect(metrics.map((metric) => metric.value)).toEqual([
      String(prototypes.length),
      versions.toLocaleString(),
      comments.toLocaleString(),
      String(ready),
    ]);
  });

  it("reads versions from creation values, falling back to currentVersion, then 0", () => {
    const metrics = buildPrototypeSummaryMetrics([
      orphan({ creationValues: { "prototype-version": "7" } }),
      orphan({ currentVersion: "3" }),
      orphan({ currentVersion: "abc" }),
      orphan({
        creationValues: { "prototype-version": "" },
        currentVersion: "2",
      }),
    ]);
    expect(metrics[1]?.value).toBe("12");
  });

  it("reports Unknown comments when any artifact lacks a comment count", () => {
    const metrics = buildPrototypeSummaryMetrics([
      orphan({ commentCount: 2 }),
      orphan({ commentCount: undefined }),
    ]);
    expect(metrics[2]?.value).toBe(UNKNOWN_PROTOTYPE_VALUE);
  });

  it("returns zeros for an empty population", () => {
    expect(
      buildPrototypeSummaryMetrics([]).map((metric) => metric.value)
    ).toEqual(["0", "0", "0", "0"]);
  });
});

describe("prototypeColumns", () => {
  it("reads status, version and comments from the fixture record", () => {
    const artifact = known(BRANCHES);
    expect(column("prototype-status").groupValue?.(artifact)).toBe(
      PrototypeStatus.ReadyForReview
    );
    expect(column("prototype-version").groupValue?.(artifact)).toBe("8");
    expect(column("open-comments").groupValue?.(artifact)).toBe("2");
  });

  it("falls back to the artifact's own numbers for rows with no fixture", () => {
    const row = orphan({
      commentCount: 5,
      creationValues: { "prototype-version": "4" },
    });
    expect(column("prototype-version").groupValue?.(row)).toBe("4");
    expect(column("open-comments").groupValue?.(row)).toBe("5");
    expect(
      column("open-comments").groupValue?.(orphan({ commentCount: undefined }))
    ).toBe(UNKNOWN_PROTOTYPE_VALUE);
  });

  it("uses Unknown for an unmapped status and sorts/filters on the same value", () => {
    const row = orphan({ status: ArtifactStatus.Failed });
    const status = column("prototype-status");
    expect(status.groupValue?.(row)).toBe(UNKNOWN_PROTOTYPE_VALUE);
    expect(status.filterValues?.(row)).toEqual([UNKNOWN_PROTOTYPE_VALUE]);
    expect(status.sortValue?.(row)).toBe(UNKNOWN_PROTOTYPE_VALUE);
  });

  it("reports hosted preview availability from fixture or collected URL", () => {
    const preview = column("preview");
    expect(preview.groupValue?.(known(BRANCHES))).toBe("Available");
    expect(
      preview.groupValue?.(
        orphan({ creationValues: { preview: "https://x.test" } })
      )
    ).toBe("Available");
    expect(
      preview.groupValue?.(orphan({ creationValues: { preview: 3 } }))
    ).toBe(NO_PROTOTYPE_VALUE);
    expect(preview.groupValue?.(orphan())).toBe(NO_PROTOTYPE_VALUE);
  });

  it("renders chip cells for chip columns and plain text for others", () => {
    renderNode(column("preview").renderCell?.(known(BRANCHES)));
    expect(screen.getByText("Available")).toBeTruthy();
    renderNode(column("open-comments").renderCell?.(known(BRANCHES)));
    expect(screen.getByText("2").className).toContain("truncate");
    expect(screen.getByText("Available").className).not.toContain("truncate");
  });
});

describe("PrototypeArtifactCanvas", () => {
  it("shows an empty state when there is no fixture record", () => {
    render(
      <PrototypeArtifactCanvas
        artifact={orphan()}
        commentsOpen={false}
        onCommentsOpenChange={() => undefined}
      />
    );
    expect(screen.getByText("No preview yet")).toBeTruthy();
    expect(detailState.props).toBeNull();
  });

  it("renders the detail with the artifact's live status over the fixture's", () => {
    render(
      <PrototypeArtifactCanvas
        artifact={{ ...known(BRANCHES), status: ArtifactStatus.Completed }}
        commentsOpen={false}
        onCommentsOpenChange={() => undefined}
      />
    );
    expect(detailState.props?.prototype.status).toBe(PrototypeStatus.HandedOff);
  });

  it("keeps the fixture status when the artifact status maps to no prototype status", () => {
    render(
      <PrototypeArtifactCanvas
        artifact={{ ...known(BRANCHES), status: ArtifactStatus.Failed }}
        commentsOpen={false}
        onCommentsOpenChange={() => undefined}
      />
    );
    expect(detailState.props?.prototype.status).toBe(
      PrototypeStatus.ReadyForReview
    );
  });
});

describe("prototypeDetails", () => {
  it("lists every version for branches-v2 and a single current one otherwise", () => {
    expect(prototypeDetails(known(BRANCHES)).versions?.length).toBeGreaterThan(
      1
    );
    const other = prototypeDetails(known("document-comments"));
    expect(other.versions).toHaveLength(1);
    expect(other.versions?.[0]?.id).toBe("5");
  });

  it("builds rows, links and activity for a known prototype", () => {
    const details = prototypeDetails(known(BRANCHES));
    const row = (id: string) =>
      details.additionalRows?.find((candidate) => candidate.id === id);
    expect(row("review-status")?.value).toBe(PrototypeStatus.ReadyForReview);
    expect(row("updated-by")?.value).toBe(
      prototypeRecord(known(BRANCHES))?.updatedBy.name
    );
    expect(details.linkedArtifacts?.map((link) => link.slug)).toEqual([
      "BR-4066",
      "PRD-595",
    ]);
    expect(details.activity?.map((entry) => entry.id)).toEqual([
      "prototype-published",
      "prototype-comments",
    ]);
    renderNode(row("hosted-preview")?.value);
    expect(
      screen
        .getByRole("link", { name: OPEN_PREVIEW_PATTERN })
        .getAttribute("href")
    ).toBe(prototypeRecord(known(BRANCHES))?.previewUrl);
  });

  it("returns an empty presentation with Unknown fields for an unknown artifact", () => {
    const details = prototypeDetails(orphan({ status: ArtifactStatus.Failed }));
    expect(details.activity).toEqual([]);
    expect(details.linkedArtifacts).toEqual([]);
    expect(details.versions).toEqual([]);
    const rows = details.additionalRows ?? [];
    expect(rows.find((r) => r.id === "review-status")?.value).toBe(
      UNKNOWN_PROTOTYPE_VALUE
    );
    expect(rows.find((r) => r.id === "updated-by")?.value).toBe(
      UNKNOWN_PROTOTYPE_VALUE
    );
    expect(rows.find((r) => r.id === "hosted-preview")?.value).toBe(
      NO_PROTOTYPE_VALUE
    );
  });

  it("links a collected preview URL for an artifact with no fixture row", () => {
    const details = prototypeDetails(
      orphan({ creationValues: { preview: "https://collected.test/p" } })
    );
    renderNode(
      details.additionalRows?.find((r) => r.id === "hosted-preview")?.value
    );
    expect(
      screen
        .getByRole("link", { name: OPEN_PREVIEW_PATTERN })
        .getAttribute("href")
    ).toBe("https://collected.test/p");
  });
});

describe("prototypeContributionTrace", () => {
  it("returns no sessions for an unknown artifact", () => {
    expect(prototypeContributionTrace(orphan()).sessions).toEqual([]);
  });

  it("derives three sessions from the prototype's version and comments", () => {
    const artifact = known(BRANCHES);
    const record = prototypeRecord(artifact);
    const trace = prototypeContributionTrace(artifact);
    expect(trace.sessions.map((s) => s.id)).toEqual([
      `${BRANCHES}-prototype-contribution-1`,
      `${BRANCHES}-prototype-contribution-2`,
      `${BRANCHES}-prototype-contribution-3`,
    ]);
    expect(trace.sessions[0]?.title).toBe(
      `Create version ${(record?.version ?? 0) - 1} of ${record?.name}`
    );
    expect(trace.sessions[1]?.outcome).toBe(
      `Resolved ${record?.openComments} anchored review comments.`
    );
    expect(trace.sessions[2]?.title).toBe(
      `Publish version ${record?.version} for review`
    );
  });
});

describe("kind", () => {
  it("tags every artifact as a prototype", () => {
    expect(
      prototypeArtifacts.every((a) => a.kind === ArtifactKind.Prototype)
    ).toBe(true);
  });
});
