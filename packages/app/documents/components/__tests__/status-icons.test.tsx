import { UNKNOWN_ARTIFACT_STATUS_DISPLAY } from "@repo/api/src/types/artifact-status-display";
import {
  DOCUMENT_STATUS_OPTIONS,
  DocumentStatus,
  ISSUE_STATUS_OPTIONS,
  IssueStatus,
} from "@repo/api/src/types/document";
import {
  DOCUMENT_STATUS_LABELS,
  ISSUE_STATUS_LABELS,
} from "@repo/app/shared/lib/artifact-status-labels";
import { NO_MEASURE_DASH_COLOR } from "@repo/design-system/components/ui/internal/status-icon-shared";
import { StatusIcon } from "@repo/design-system/components/ui/status-icon";
import { StatusDash } from "@repo/design-system/components/ui/status-icon-primitives";
import { StatusPercentageIcon } from "@repo/design-system/components/ui/status-percentage-icon";
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ArtifactStatusIcon } from "../artifact-status-icon";
import { DocumentStatusIcon } from "../document-status-icon";
import { IssueStatusIcon } from "../issue-status-icon";

function svgOf(container: HTMLElement): SVGSVGElement {
  const svg = container.querySelector("svg");
  if (!svg) {
    throw new Error("expected an svg to render");
  }
  return svg as SVGSVGElement;
}

describe("DocumentStatusIcon", () => {
  it("renders an svg with the status label for every DocumentStatus", () => {
    for (const status of DOCUMENT_STATUS_OPTIONS) {
      const { container } = render(<DocumentStatusIcon status={status} />);
      expect(svgOf(container).getAttribute("aria-label")).toBe(
        DOCUMENT_STATUS_LABELS[status]
      );
    }
  });

  it("renders Changes Requested, Executed and Obsolete as filled glyphs (a path), not rings", () => {
    for (const status of [
      DocumentStatus.ChangesRequested,
      DocumentStatus.Executed,
      DocumentStatus.Obsolete,
    ]) {
      const { container } = render(<DocumentStatusIcon status={status} />);
      expect(container.querySelector("path")).not.toBeNull();
    }
  });

  it("renders Approved as a full (100%) ring, not a filled glyph", () => {
    const { container } = render(
      <DocumentStatusIcon status={DocumentStatus.Approved} />
    );
    expect(container.querySelector("path")).toBeNull();
    expect(container.querySelectorAll("circle").length).toBeGreaterThan(1);
  });

  it("renders Draft as an empty ring (no progress path)", () => {
    const { container } = render(
      <DocumentStatusIcon status={DocumentStatus.Draft} />
    );
    expect(container.querySelector("path")).toBeNull();
    expect(container.querySelectorAll("circle").length).toBe(1);
  });

  it("keeps caller spread overrides for the filled terminal mark", () => {
    const { container } = render(
      <DocumentStatusIcon
        fill="rgb(1, 2, 3)"
        status={DocumentStatus.Executed}
      />
    );

    expect(container.querySelector("circle")?.getAttribute("fill")).toBe(
      "rgb(1, 2, 3)"
    );
  });

  it.each(["__proto__", "constructor", "toString"])(
    "treats prototype-chain status %s as unknown",
    (status) => {
      const { container } = render(
        <DocumentStatusIcon status={status as DocumentStatus} />
      );

      expect(svgOf(container).getAttribute("aria-label")).toBe(
        UNKNOWN_ARTIFACT_STATUS_DISPLAY.accessibleName
      );
      expect(container.querySelector("path")).toBeNull();
      expect(container.querySelector("circle")?.getAttribute("stroke")).toBe(
        "var(--progress)"
      );
    }
  );
});

describe("IssueStatusIcon", () => {
  it("renders an svg with the status label for every IssueStatus", () => {
    for (const status of ISSUE_STATUS_OPTIONS) {
      const { container } = render(<IssueStatusIcon status={status} />);
      expect(svgOf(container).getAttribute("aria-label")).toBe(
        ISSUE_STATUS_LABELS[status]
      );
    }
  });

  it("renders Triage, Blocked, Done and Canceled as filled glyphs", () => {
    for (const status of [
      IssueStatus.Triage,
      IssueStatus.Blocked,
      IssueStatus.Done,
      IssueStatus.Canceled,
    ]) {
      const { container } = render(<IssueStatusIcon status={status} />);
      expect(container.querySelector("path")).not.toBeNull();
    }
  });

  it("renders Backlog as a dashed ring", () => {
    const { container } = render(
      <IssueStatusIcon status={IssueStatus.Backlog} />
    );
    const track = container.querySelector("circle");
    expect(track?.getAttribute("stroke-dasharray")).toBe("3 3");
  });

  it("keeps caller spread overrides for the filled terminal mark", () => {
    const { container } = render(
      <IssueStatusIcon fill="rgb(4, 5, 6)" status={IssueStatus.Done} />
    );

    expect(container.querySelector("circle")?.getAttribute("fill")).toBe(
      "rgb(4, 5, 6)"
    );
  });

  it.each(["__proto__", "constructor", "toString"])(
    "treats prototype-chain status %s as unknown",
    (status) => {
      const { container } = render(
        <IssueStatusIcon status={status as IssueStatus} />
      );

      expect(svgOf(container).getAttribute("aria-label")).toBe(
        UNKNOWN_ARTIFACT_STATUS_DISPLAY.accessibleName
      );
      expect(container.querySelector("path")).toBeNull();
      expect(container.querySelector("circle")?.getAttribute("stroke")).toBe(
        "var(--progress)"
      );
    }
  );
});

describe("empty population vs 0% vs Backlog (ISS-4835 / ISS-4812)", () => {
  const emptyMark = () =>
    render(
      <StatusPercentageIcon
        label="No documents or issues yet"
        size={16}
        value={null}
      />
    ).container;
  const zeroMark = () =>
    render(<StatusPercentageIcon size={16} value={0} />).container;
  const backlogMark = () =>
    render(<IssueStatusIcon size={16} status={IssueStatus.Backlog} />)
      .container;

  it("renders the empty population as a dash, with no ring at all", () => {
    const container = emptyMark();
    expect(container.querySelector("line")).not.toBeNull();
    expect(container.querySelector("circle")).toBeNull();
  });

  it("renders a real 0% and Backlog as rings, with no dash", () => {
    for (const container of [zeroMark(), backlogMark()]) {
      expect(container.querySelector("circle")).not.toBeNull();
      expect(container.querySelector("line")).toBeNull();
    }
  });

  it("renders three different marks for the three states at 16px", () => {
    const marks = [
      emptyMark().innerHTML,
      zeroMark().innerHTML,
      backlogMark().innerHTML,
    ];
    expect(new Set(marks).size).toBe(marks.length);
  });

  it("gives the empty mark the same box as the ring it replaces", () => {
    const empty = svgOf(emptyMark());
    const zero = svgOf(zeroMark());
    expect(empty.getAttribute("width")).toBe(zero.getAttribute("width"));
    expect(empty.getAttribute("height")).toBe(zero.getAttribute("height"));
    expect(empty.getAttribute("viewBox")).toBe(zero.getAttribute("viewBox"));
  });

  it("names the empty mark, since a bare dash carries no meaning on its own", () => {
    expect(svgOf(emptyMark()).getAttribute("aria-label")).toBe(
      "No documents or issues yet"
    );
    expect(svgOf(emptyMark()).getAttribute("role")).toBe("img");
  });

  it("keeps caller spread overrides for the complete percentage mark", () => {
    const { container } = render(
      <StatusPercentageIcon fill="rgb(7, 8, 9)" size={16} value={100} />
    );

    expect(container.querySelector("circle")?.getAttribute("fill")).toBe(
      "rgb(7, 8, 9)"
    );
  });
});

describe("StatusDash color prop", () => {
  function lineOf(container: HTMLElement): SVGLineElement {
    const line = container.querySelector("line");
    if (!line) {
      throw new Error("expected a line to render");
    }
    return line as SVGLineElement;
  }

  it("defaults to the muted no-measure tone", () => {
    const { container } = render(<StatusDash label="Nothing to measure" />);
    expect(lineOf(container).getAttribute("stroke")).toBe(
      NO_MEASURE_DASH_COLOR
    );
  });

  it("honors an explicit tone without changing the mark's shape or box", () => {
    const { container } = render(
      <StatusDash color="var(--destructive)" label="Nothing to measure" />
    );
    expect(lineOf(container).getAttribute("stroke")).toBe("var(--destructive)");
    expect(container.querySelector("circle")).toBeNull();
    expect(svgOf(container).getAttribute("viewBox")).toBe(
      svgOf(
        render(<StatusDash label="Nothing to measure" />).container
      ).getAttribute("viewBox")
    );
  });

  it("does not leak the tone onto the svg as a color attribute", () => {
    const { container } = render(
      <StatusDash color="var(--destructive)" label="Nothing to measure" />
    );
    expect(svgOf(container).getAttribute("color")).toBeNull();
  });
});

describe("ArtifactStatusIcon", () => {
  it("renders the Feature form for a feature-only status", () => {
    const { container } = render(
      <ArtifactStatusIcon status={IssueStatus.Triage} />
    );
    expect(svgOf(container).getAttribute("aria-label")).toBe(
      ISSUE_STATUS_LABELS[IssueStatus.Triage]
    );
  });

  it("renders the Document form for a document-only status", () => {
    const { container } = render(
      <ArtifactStatusIcon status={DocumentStatus.Approved} />
    );
    expect(svgOf(container).getAttribute("aria-label")).toBe(
      DOCUMENT_STATUS_LABELS[DocumentStatus.Approved]
    );
  });

  it("renders IN_REVIEW canonically (the same node for both vocabularies)", () => {
    const asDoc = render(
      <ArtifactStatusIcon status={DocumentStatus.InReview} />
    ).container.innerHTML;
    const asFeature = render(
      <ArtifactStatusIcon status={IssueStatus.InReview} />
    ).container.innerHTML;
    expect(asDoc).toBe(asFeature);
  });

  it("renders a neutral marker (not a mislabeled 'Draft') for an unrecognized status", () => {
    const { container } = render(
      <ArtifactStatusIcon status={"MERGED" as never} />
    );
    const label = svgOf(container).getAttribute("aria-label");
    expect(label).not.toBe("Draft");
    expect(label).toBe("Status");
  });
});

describe("one mark per meaning across the status families (ISS-9557)", () => {
  const SHARED_MARKS = [
    {
      mark: "complete",
      document: DocumentStatus.Executed,
      issue: IssueStatus.Done,
      phase: "complete",
    },
    {
      mark: "terminal by decision",
      document: DocumentStatus.Obsolete,
      issue: IssueStatus.Canceled,
      phase: "wont-do",
    },
    {
      mark: "needs attention",
      document: DocumentStatus.ChangesRequested,
      issue: IssueStatus.Blocked,
      phase: null,
    },
    {
      mark: "not started",
      document: DocumentStatus.Draft,
      issue: IssueStatus.Todo,
      phase: "todo",
    },
    {
      mark: "half done",
      document: DocumentStatus.InReview,
      issue: IssueStatus.InProgress,
      phase: "in-progress",
    },
    {
      mark: "fully measured",
      document: DocumentStatus.Approved,
      issue: null,
      phase: "executed",
    },
    {
      mark: "lowest commitment",
      document: null,
      issue: IssueStatus.Backlog,
      phase: "backlog",
    },
  ] as const;

  function markOf(container: HTMLElement): string {
    return svgOf(container).innerHTML;
  }

  it.each(SHARED_MARKS)(
    "draws the same $mark mark in every vocabulary that has it",
    ({ document: documentStatus, issue, phase }) => {
      const drawn: string[] = [];
      if (documentStatus) {
        drawn.push(
          markOf(
            render(<DocumentStatusIcon status={documentStatus} />).container
          )
        );
      }
      if (issue) {
        drawn.push(
          markOf(render(<IssueStatusIcon status={issue} />).container)
        );
      }
      if (phase) {
        drawn.push(markOf(render(<StatusIcon status={phase} />).container));
      }

      expect(drawn.length).toBeGreaterThan(1);
      expect(new Set(drawn).size).toBe(1);
    }
  );

  it("still names each shared mark in its own artifact's words", () => {
    const asDocument = svgOf(
      render(<DocumentStatusIcon status={DocumentStatus.Executed} />).container
    ).getAttribute("aria-label");
    const asIssue = svgOf(
      render(<IssueStatusIcon status={IssueStatus.Done} />).container
    ).getAttribute("aria-label");

    expect(asDocument).toBe(DOCUMENT_STATUS_LABELS[DocumentStatus.Executed]);
    expect(asIssue).toBe(ISSUE_STATUS_LABELS[IssueStatus.Done]);
    expect(asDocument).not.toBe(asIssue);
  });

  it("keeps In review a DIFFERENT mark for a Document than for an Issue", () => {
    const asDocument = markOf(
      render(<DocumentStatusIcon status={DocumentStatus.InReview} />).container
    );
    const asIssue = markOf(
      render(<IssueStatusIcon status={IssueStatus.InReview} />).container
    );

    expect(asDocument).not.toBe(asIssue);
  });

  it("draws a status string outside the enum as the blank ring, not a real mark", () => {
    const unknown = render(
      <DocumentStatusIcon status={"NOT_A_STATUS" as DocumentStatus} />
    ).container;
    const draft = render(
      <DocumentStatusIcon status={DocumentStatus.Draft} />
    ).container;

    expect(markOf(unknown)).not.toBe(markOf(draft));
    expect(unknown.querySelector("path")).toBeNull();
    const track = unknown.querySelectorAll("circle");
    expect(track).toHaveLength(1);
    expect(track[0].getAttribute("stroke")).toBe("var(--progress)");
    expect(track[0].getAttribute("stroke-dasharray")).toBeNull();

    expect(svgOf(unknown).getAttribute("aria-label")).toBe(
      UNKNOWN_ARTIFACT_STATUS_DISPLAY.accessibleName
    );
    expect(svgOf(draft).getAttribute("aria-label")).toBe(
      DOCUMENT_STATUS_LABELS[DocumentStatus.Draft]
    );
  });
});
