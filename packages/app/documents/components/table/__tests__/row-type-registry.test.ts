import { ArtifactType } from "@repo/api/src/types/artifact";
import { BranchStatus } from "@repo/api/src/types/branch";
import {
  DOCUMENT_ROUTE_PREFIX,
  DocumentStatus,
  DocumentType,
  IssueStatus,
} from "@repo/api/src/types/document";
import { GitHubPRState } from "@repo/api/src/types/github";
import { ProjectStatus } from "@repo/api/src/types/project";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { BRANCH_STATUS_CONFIG } from "@repo/app/branches/lib/branch-row";
import {
  getRowTypeConfig,
  isDocumentRowItem,
  isRowItemCompleted,
  isTerminalSessionStatus,
} from "@repo/app/documents/components/table/row-type-registry";
import {
  makeArtifact,
  makeFeatureArtifact,
  makePlanArtifact,
  makeRawArtifact,
} from "@repo/app/shared/test-fixtures/documents";
import { makeProject } from "@repo/app/shared/test-fixtures/project";
import { describe, expect, it } from "vitest";

describe("getRowTypeConfig", () => {
  it("returns null for project rows (not artifacts)", () => {
    expect(
      getRowTypeConfig({ kind: "project", data: makeProject() })
    ).toBeNull();
  });

  it("derives document config from the subtype (badge, route, capabilities)", () => {
    const prd = getRowTypeConfig({ kind: "document", data: makeArtifact() });
    expect(prd?.badgeLabel).toBe("PRD");
    expect(prd?.route).toBe(`/${DOCUMENT_ROUTE_PREFIX}/PRD-1`);
    expect(prd?.editable).toBe(true);
    expect(prd?.deletable).toBe(true);

    const plan = getRowTypeConfig({
      kind: "document",
      data: makePlanArtifact(),
    });
    expect(plan?.badgeLabel).toBe("Plan");
    expect(plan?.route).toBe(`/${DOCUMENT_ROUTE_PREFIX}/PLAN-1`);

    const feature = getRowTypeConfig({
      kind: "document",
      data: makeFeatureArtifact(),
    });
    expect(feature?.badgeLabel).toBe("Issue");
    expect(feature?.route).toBe(`/${DOCUMENT_ROUTE_PREFIX}/FEAT-1`);
    expect(feature?.deleteDialogTitle).toBe("Issue");
    expect(prd?.deleteDialogTitle).toBe("Document");
    expect(prd?.deleteDialogDescription).toBeNull();

    const template = getRowTypeConfig({
      kind: "document",
      data: makeArtifact({ type: DocumentType.Template }),
    });
    expect(template?.badgeLabel).toBe("Template");
    expect(template?.route).toBeNull();

    const doc = getRowTypeConfig({
      kind: "document",
      data: makeArtifact({ type: DocumentType.Doc, slug: "onboarding" }),
    });
    expect(doc?.route).toBe(`/${DOCUMENT_ROUTE_PREFIX}/onboarding`);
    expect(doc?.deleteDialogTitle).toBe("Document");
  });

  it("configures branch rows as read-only Pull Request rows routed to the build page", () => {
    const config = getRowTypeConfig({
      kind: "branch",
      data: makeRawArtifact(ArtifactType.Branch, {
        id: "br-1",
        status: "MERGED",
      }),
    });
    expect(config?.badgeLabel).toBe("Pull Request");
    expect(config?.route).toBeNull();
    expect(config?.editable).toBe(false);
    expect(config?.deletable).toBe(true);
    expect(config?.statusIcon).toBe("complete");
    expect(config?.statusLabel).toBe("Merged");
    expect(config?.deleteDialogTitle).toBe("Pull Request from Closedloop");
    expect(config?.deleteDialogDescription?.("My PR")).toContain(
      'removes "My PR" from Closedloop only'
    );
  });

  it("configures session rows: navigable to the session detail page, not deletable", () => {
    const config = getRowTypeConfig({
      kind: "session",
      data: makeRawArtifact(ArtifactType.Session, { id: "ses-1" }),
    });
    expect(config?.badgeLabel).toBe("Session");
    expect(config?.route).toBe("/sessions/ses-1");
    expect(config?.editable).toBe(false);
    expect(config?.deletable).toBe(false);
  });

  it("maps free-form session statuses onto status icons", () => {
    const iconFor = (status: string) =>
      getRowTypeConfig({
        kind: "session",
        data: makeRawArtifact(ArtifactType.Session, { status }),
      })?.statusIcon;

    expect(iconFor(SESSION_STATUS.INACTIVE)).toBe("complete");
    expect(iconFor(SESSION_STATUS.ERROR)).toBe("failed");
    expect(iconFor("waiting")).toBe("in-progress");
    expect(iconFor("active")).toBe("in-progress");
    expect(iconFor("some-new-harness-state")).toBe("in-progress");
    expect(iconFor("failed")).toBe("in-progress");
  });

  it("maps branch statuses onto status labels", () => {
    const labelFor = (status: string) =>
      getRowTypeConfig({
        kind: "branch",
        data: makeRawArtifact(ArtifactType.Branch, { status }),
      })?.statusLabel;

    expect(labelFor(GitHubPRState.Open)).toBe("Open");
    expect(labelFor(GitHubPRState.Merged)).toBe("Merged");
    expect(labelFor(GitHubPRState.Closed)).toBe("Closed");
    expect(labelFor("ACTIVE")).toBe("Active");
  });

  it("labels the server-projected branch statuses with the Branches list's labels (ISS-13971 ruling)", () => {
    const labelFor = (status: string) =>
      getRowTypeConfig({
        kind: "branch",
        data: makeRawArtifact(ArtifactType.Branch, { status }),
      })?.statusLabel;

    expect(labelFor(BranchStatus.Review)).toBe(
      BRANCH_STATUS_CONFIG[BranchStatus.Review].label
    );
    expect(labelFor(BranchStatus.Blocked)).toBe(
      BRANCH_STATUS_CONFIG[BranchStatus.Blocked].label
    );
    expect(labelFor(BranchStatus.Draft)).toBe(
      BRANCH_STATUS_CONFIG[BranchStatus.Draft].label
    );
  });

  it("labels a branch row by the tree's canonical branchStatus over the raw OPEN column (ISS-14584)", () => {
    const labelFor = (branchStatus: string | undefined) =>
      getRowTypeConfig({
        kind: "branch",
        data: {
          ...makeRawArtifact(ArtifactType.Branch, {
            status: GitHubPRState.Open,
          }),
          ...(branchStatus === undefined
            ? {}
            : { branchStatus: branchStatus as BranchStatus }),
        },
      })?.statusLabel;

    expect(labelFor(BranchStatus.Draft)).toBe(
      BRANCH_STATUS_CONFIG[BranchStatus.Draft].label
    );
    expect(labelFor(BranchStatus.Merged)).toBe(
      BRANCH_STATUS_CONFIG[BranchStatus.Merged].label
    );
    expect(labelFor(undefined)).toBe("Open");
    expect(labelFor("not-a-branch-status")).toBe("Open");
  });

  it("maps free-form session statuses onto status labels", () => {
    const labelFor = (status: string) =>
      getRowTypeConfig({
        kind: "session",
        data: makeRawArtifact(ArtifactType.Session, { status }),
      })?.statusLabel;

    expect(labelFor(SESSION_STATUS.INACTIVE)).toBe("Inactive");
    expect(labelFor("waiting")).toBe("Active");
    expect(labelFor(SESSION_STATUS.ACTIVE)).toBe("Active");
    expect(labelFor(SESSION_STATUS.ERROR)).toBe("Failed");
    expect(labelFor("some-new-harness-state")).toBe("Active");
  });
});

describe("isTerminalSessionStatus", () => {
  it("decides terminality by the canonical fold", () => {
    expect(isTerminalSessionStatus("error")).toBe(true);
    expect(isTerminalSessionStatus("inactive")).toBe(true);
    expect(isTerminalSessionStatus("ERROR")).toBe(true);
    expect(isTerminalSessionStatus("active")).toBe(false);
    expect(isTerminalSessionStatus("waiting")).toBe(false);
  });

  it("no longer treats an unrecognised spelling as terminal", () => {
    expect(isTerminalSessionStatus("failed")).toBe(false);
    expect(isTerminalSessionStatus("execution_failed")).toBe(false);
    expect(isTerminalSessionStatus("timeout_error")).toBe(false);
  });

  it("does not match the substring false positives the arms admitted", () => {
    expect(isTerminalSessionStatus("no_error")).toBe(false);
    expect(isTerminalSessionStatus("error_recovery")).toBe(false);
    expect(isTerminalSessionStatus("failover")).toBe(false);
    expect(isTerminalSessionStatus("unfailed")).toBe(false);
  });
});

describe("isRowItemCompleted", () => {
  it("evaluates completion against each row kind's status vocabulary", () => {
    expect(
      isRowItemCompleted({
        kind: "document",
        data: makeArtifact({ status: DocumentStatus.Approved }),
      })
    ).toBe(false);
    expect(
      isRowItemCompleted({
        kind: "document",
        data: makeArtifact({ status: DocumentStatus.Executed }),
      })
    ).toBe(true);
    expect(
      isRowItemCompleted({
        kind: "document",
        data: makeArtifact({ status: DocumentStatus.Obsolete }),
      })
    ).toBe(true);
    expect(
      isRowItemCompleted({
        kind: "document",
        data: makeArtifact({ status: DocumentStatus.Draft }),
      })
    ).toBe(false);
    expect(
      isRowItemCompleted({
        kind: "document",
        data: makeFeatureArtifact({ status: IssueStatus.Done }),
      })
    ).toBe(true);
    expect(
      isRowItemCompleted({
        kind: "document",
        data: makeFeatureArtifact({ status: IssueStatus.Canceled }),
      })
    ).toBe(true);
    expect(
      isRowItemCompleted({
        kind: "document",
        data: makeFeatureArtifact({ status: IssueStatus.InProgress }),
      })
    ).toBe(false);
    expect(
      isRowItemCompleted({
        kind: "branch",
        data: makeRawArtifact(ArtifactType.Branch, {
          status: GitHubPRState.Merged,
        }),
      })
    ).toBe(true);
    expect(
      isRowItemCompleted({
        kind: "branch",
        data: makeRawArtifact(ArtifactType.Branch, {
          status: GitHubPRState.Open,
        }),
      })
    ).toBe(false);
    expect(
      isRowItemCompleted({
        kind: "session",
        data: makeRawArtifact(ArtifactType.Session, {
          status: "execution_failed",
        }),
      })
    ).toBe(false);
    expect(
      isRowItemCompleted({
        kind: "session",
        data: makeRawArtifact(ArtifactType.Session, {
          status: SESSION_STATUS.ERROR,
        }),
      })
    ).toBe(true);
    expect(
      isRowItemCompleted({
        kind: "session",
        data: makeRawArtifact(ArtifactType.Session, {
          status: SESSION_STATUS.INACTIVE,
        }),
      })
    ).toBe(true);
    expect(
      isRowItemCompleted({
        kind: "session",
        data: makeRawArtifact(ArtifactType.Session, { status: "active" }),
      })
    ).toBe(false);
    expect(
      isRowItemCompleted({
        kind: "project",
        data: makeProject({ status: ProjectStatus.Completed }),
      })
    ).toBe(false);
  });
});

describe("isDocumentRowItem", () => {
  it("narrows to document rows only", () => {
    expect(isDocumentRowItem({ kind: "document", data: makeArtifact() })).toBe(
      true
    );
    expect(
      isDocumentRowItem({
        kind: "branch",
        data: makeRawArtifact(ArtifactType.Branch),
      })
    ).toBe(false);
    expect(
      isDocumentRowItem({
        kind: "session",
        data: makeRawArtifact(ArtifactType.Session),
      })
    ).toBe(false);
  });
});
