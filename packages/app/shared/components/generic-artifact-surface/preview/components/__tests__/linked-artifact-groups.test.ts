import {
  type ArtifactLinkEndpoint,
  ArtifactLinkOrigin,
  type ArtifactLinkWithEndpoints,
  ArtifactSubtype,
  ArtifactType,
  LinkType,
  type PullRequestDetail,
} from "@repo/api/src/types/artifact";
import { ArtifactStatusVocabulary } from "@repo/api/src/types/artifact-status-contract";
import { GitHubPRState } from "@repo/api/src/types/github";
import { SessionArtifactLinkKind } from "@repo/api/src/types/session-pr-link-metadata";
import { describe, expect, it, vi } from "vitest";
import { ArtifactTypeIcons, GenericArtifactIcon } from "../artifact-icons";
import {
  LINKED_ARTIFACT_GROUP_HEADINGS,
  LINKED_ARTIFACT_RELATIONSHIP_LABELS,
  LinkEnd,
  type LinkedArtifactExtraPullRequest,
  linkedArtifactGroups,
} from "../linked-artifact-groups";
import {
  linkEndpoint as endpoint,
  resolvedLink as link,
  pullRequestDetail as pullRequest,
} from "./support/linked-artifact-fixtures";

const PAGE_ID = "page-artifact";
const page = endpoint({ id: PAGE_ID, type: ArtifactType.Session });
const hrefFor = (target: ArtifactLinkEndpoint) => `/artifacts/${target.id}`;
const pullRequestStatus = (pullRequest: PullRequestDetail) =>
  `state:${pullRequest.prState}`;

describe("linkedArtifactGroups", () => {
  it("states the operator-approved relationship words (Kerensa Whitlock 2026-10-09)", () => {
    expect(LINKED_ARTIFACT_RELATIONSHIP_LABELS).toEqual({
      [LinkType.Produces]: {
        [LinkEnd.Source]: "Produces",
        [LinkEnd.Target]: "Produced by",
      },
      [LinkType.Blocks]: {
        [LinkEnd.Source]: "Blocking",
        [LinkEnd.Target]: "Blocked by",
      },
      [LinkType.RelatesTo]: {
        [LinkEnd.Source]: "Related to",
        [LinkEnd.Target]: "Related to",
      },
    });
    expect(LINKED_ARTIFACT_GROUP_HEADINGS).toEqual({
      [ArtifactType.Document]: "Documents",
      [ArtifactType.Branch]: "Branches & pull requests",
      [ArtifactType.Session]: "Sessions",
      [ArtifactType.Deployment]: "Deployments",
    });
  });

  it("draws a row for every (link type x page end) cell, with no relationship (ISS-14863)", () => {
    const cells = Object.values(LinkType).flatMap((linkType) =>
      Object.values(LinkEnd).map((end) => ({ end, linkType }))
    );
    const links = cells.map(({ end, linkType }, index) => {
      const far = endpoint({
        id: `doc-${index}`,
        type: ArtifactType.Document,
      });
      return end === LinkEnd.Source
        ? link(`link-${index}`, linkType, page, far)
        : link(`link-${index}`, linkType, far, page);
    });

    const [documents] = linkedArtifactGroups({
      hrefFor,
      links,
      pageArtifactId: PAGE_ID,
      pullRequestStatus,
    });

    expect(documents?.rows).toHaveLength(cells.length);
    for (const row of documents?.rows ?? []) {
      expect(row).not.toHaveProperty("relationship");
    }
  });

  it("states a document's and an issue's own status and assignee, each in its vocabulary (ISS-14863)", () => {
    const assignee = {
      avatarUrl: null,
      email: "taylor@example.com",
      firstName: "Taylor",
      id: "user-1",
      lastName: "Morgan",
    };
    const issue = endpoint({
      assignee,
      id: "issue-1",
      status: "DONE",
      subtype: ArtifactSubtype.Feature,
      type: ArtifactType.Document,
    });
    const prd = endpoint({
      assignee: null,
      id: "prd-1",
      status: "IN_REVIEW",
      subtype: ArtifactSubtype.Prd,
      type: ArtifactType.Document,
    });
    // An API build from before ISS-7732 omits the key.
    const plan = endpoint({
      id: "plan-1",
      status: "DRAFT",
      subtype: ArtifactSubtype.ImplementationPlan,
      type: ArtifactType.Document,
    });

    const [documents, issues] = linkedArtifactGroups({
      hrefFor,
      links: [
        link("a", LinkType.Produces, page, issue),
        link("b", LinkType.Produces, page, prd),
        link("c", LinkType.Produces, page, plan),
      ],
      pageArtifactId: PAGE_ID,
      pullRequestStatus,
    });

    expect(issues?.rows[0]).toMatchObject({
      assignee,
      statusView: {
        artifactId: "issue-1",
        raw: "DONE",
        vocabulary: ArtifactStatusVocabulary.Issue,
      },
    });
    expect(documents?.rows).toMatchObject([
      {
        assignee: null,
        statusView: {
          artifactId: "prd-1",
          raw: "IN_REVIEW",
          vocabulary: ArtifactStatusVocabulary.Document,
        },
      },
      {
        statusView: {
          raw: "DRAFT",
          vocabulary: ArtifactStatusVocabulary.Document,
        },
      },
    ]);
    // A missing assignee stays a blank cell, not a confident "Unassigned".
    expect(documents?.rows[1]?.assignee).toBeUndefined();
  });

  it("leaves a session's and a branch's Status and Assignee blank, except a pull request's lifecycle", () => {
    const session = endpoint({
      id: "session-1",
      status: "active",
      type: ArtifactType.Session,
    });
    const branch = endpoint({
      branch: { branchName: "feat/no-pr", currentPullRequest: null },
      id: "branch-1",
      type: ArtifactType.Branch,
    });
    const withPr = endpoint({
      branch: {
        branchName: "feat/with-pr",
        currentPullRequest: pullRequest({
          number: 7,
          prState: GitHubPRState.Open,
        }),
      },
      id: "branch-2",
      type: ArtifactType.Branch,
    });

    const rows = linkedArtifactGroups({
      hrefFor,
      links: [
        link("a", LinkType.Produces, page, session),
        link("b", LinkType.Produces, page, branch),
        link("c", LinkType.Produces, page, withPr),
      ],
      pageArtifactId: PAGE_ID,
      pullRequestStatus,
    }).flatMap((group) => group.rows);

    for (const row of rows) {
      expect(row.assignee).toBeUndefined();
      expect(row.statusView).toBeUndefined();
    }
    expect(rows.map((row) => row.status ?? null)).toEqual([
      null,
      null,
      `state:${GitHubPRState.Open}`,
    ]);
  });

  it("draws no row for a linked Storybook story", () => {
    const story = endpoint({
      id: "story-1",
      type: ArtifactType.StorybookStory,
    });
    const document = endpoint({ id: "doc-1", type: ArtifactType.Document });
    const groups = linkedArtifactGroups({
      hrefFor,
      links: [
        link("link-story", LinkType.RelatesTo, page, story),
        link("link-doc", LinkType.RelatesTo, page, document),
      ],
      pageArtifactId: PAGE_ID,
      pullRequestStatus,
    });

    expect(groups.map((group) => group.key)).toEqual([ArtifactType.Document]);
  });

  it("collapses two link rows to one branch into one row", () => {
    const branch = endpoint({ id: "branch-1", type: ArtifactType.Branch });
    const groups = linkedArtifactGroups({
      hrefFor,
      links: [
        link("session-pr", LinkType.RelatesTo, page, branch),
        link("session-branch", LinkType.RelatesTo, page, branch),
      ],
      pageArtifactId: PAGE_ID,
      pullRequestStatus,
    });

    expect(groups).toHaveLength(1);
    expect(groups[0]?.rows).toHaveLength(1);
  });

  it("draws one row for an artifact linked twice with different link types and ends, which removes both links (Nerys Applethwaite 2026-12-01, ISS-14863)", () => {
    const document = endpoint({ id: "doc-1", type: ArtifactType.Document });
    const other = endpoint({ id: "doc-2", type: ArtifactType.Document });
    const [documents] = linkedArtifactGroups({
      hrefFor,
      links: [
        link("produces", LinkType.Produces, page, document),
        link("other", LinkType.RelatesTo, page, other),
        link("relates", LinkType.RelatesTo, document, page),
      ],
      pageArtifactId: PAGE_ID,
      pullRequestStatus,
    });

    expect(
      documents?.rows.map(({ key, linkIds }) => ({ key, linkIds }))
    ).toEqual([
      { key: "doc-1", linkIds: ["produces", "relates"] },
      { key: "doc-2", linkIds: ["other"] },
    ]);
  });

  it("draws a branch with a current pull request as that pull request, and one without as the branch", () => {
    const withPr = endpoint({
      branch: {
        branchName: "feat/with-pr",
        currentPullRequest: pullRequest({
          number: 41,
          prState: GitHubPRState.Merged,
          title: "Ship the table",
        }),
      },
      id: "branch-pr",
      name: "branch artifact name",
      type: ArtifactType.Branch,
    });
    const withoutPr = endpoint({
      branch: { branchName: "feat/no-pr", currentPullRequest: null },
      id: "branch-plain",
      name: "branch artifact name",
      slug: null,
      type: ArtifactType.Branch,
    });

    const [branches] = linkedArtifactGroups({
      hrefFor,
      links: [
        link("a", LinkType.RelatesTo, page, withPr),
        link("b", LinkType.RelatesTo, page, withoutPr),
      ],
      pageArtifactId: PAGE_ID,
      pullRequestStatus,
    });

    expect(branches?.heading).toBe(
      LINKED_ARTIFACT_GROUP_HEADINGS[ArtifactType.Branch]
    );
    expect(branches?.rows[0]).toMatchObject({
      href: "/artifacts/branch-pr",
      icon: ArtifactTypeIcons.Branch,
      name: "Ship the table",
      slug: "#41",
      status: `state:${GitHubPRState.Merged}`,
    });
    expect(branches?.rows[1]).toMatchObject({
      href: "/artifacts/branch-plain",
      name: "feat/no-pr",
      slug: null,
    });
    expect(branches?.rows[1]?.status).toBeUndefined();
  });

  it("resolves each row from its own artifact", () => {
    const issue = endpoint({
      id: "issue-1",
      name: "An issue",
      slug: "ISS-1",
      subtype: ArtifactSubtype.Feature,
      type: ArtifactType.Document,
    });
    const prd = endpoint({
      id: "prd-1",
      name: "A PRD",
      slug: "PRD-1",
      subtype: ArtifactSubtype.Prd,
      type: ArtifactType.Document,
    });

    const [documents, issues] = linkedArtifactGroups({
      hrefFor,
      links: [
        link("a", LinkType.Produces, issue, page),
        link("b", LinkType.Blocks, page, prd),
      ],
      pageArtifactId: PAGE_ID,
      pullRequestStatus,
    });

    expect(documents?.rows).toMatchObject([
      {
        href: "/artifacts/prd-1",
        icon: ArtifactTypeIcons.Document,
        name: "A PRD",
        slug: "PRD-1",
      },
    ]);
    expect(issues?.rows).toMatchObject([
      {
        href: "/artifacts/issue-1",
        icon: ArtifactTypeIcons.Issue,
        name: "An issue",
        slug: "ISS-1",
      },
    ]);
  });

  it("still draws a far type and a link type this build does not know", () => {
    const unknownType: string = "WORKFLOW";
    const unknownLinkType: string = "DUPLICATES";
    const workflow = Object.assign(
      endpoint({
        id: "workflow-1",
        name: "A workflow",
        type: ArtifactType.Document,
      }),
      { type: unknownType }
    );
    const document = endpoint({ id: "doc-1", type: ArtifactType.Document });
    const unknownLink = Object.assign(
      link("c", LinkType.RelatesTo, page, document),
      { linkType: unknownLinkType }
    );

    const groups = linkedArtifactGroups({
      hrefFor,
      links: [link("a", LinkType.RelatesTo, workflow, page), unknownLink],
      pageArtifactId: PAGE_ID,
      pullRequestStatus,
    });

    expect(groups.map((group) => group.heading)).toEqual([
      LINKED_ARTIFACT_GROUP_HEADINGS[ArtifactType.Document],
      unknownType,
    ]);
    expect(groups[0]?.rows[0]).toMatchObject({
      key: "doc-1",
      linkIds: ["c"],
    });
    expect(groups[1]?.rows[0]).toMatchObject({
      icon: GenericArtifactIcon,
      name: "A workflow",
    });
  });

  it("groups by type in the Details tab's order, Issues apart from Documents, and adds a host's pull requests after the branch group's links (ISS-12412)", () => {
    const session = endpoint({ id: "session-2", type: ArtifactType.Session });
    const document = endpoint({ id: "doc-1", type: ArtifactType.Document });
    const issue = endpoint({
      id: "issue-1",
      subtype: ArtifactSubtype.Feature,
      type: ArtifactType.Document,
    });
    const deployment = endpoint({
      id: "deploy-1",
      type: ArtifactType.Deployment,
    });
    const groups = linkedArtifactGroups({
      extraPullRequests: [extraPullRequest({ number: "9" })],
      hrefFor,
      links: [
        link("d", LinkType.RelatesTo, page, deployment),
        link("c", LinkType.RelatesTo, page, issue),
        link("a", LinkType.RelatesTo, page, session),
        link("b", LinkType.RelatesTo, page, document),
      ],
      pageArtifactId: PAGE_ID,
      pullRequestStatus,
    });

    expect(groups.map((group) => group.heading)).toEqual([
      "Documents",
      "Sessions",
      "Issues",
      "Branches & pull requests",
      "Deployments",
    ]);
    expect(groups[3]?.rows).toMatchObject([
      {
        href: "https://github.com/o/r/pull/9",
        icon: ArtifactTypeIcons.Branch,
        name: "Host title",
        slug: "#9",
        status: "Open",
      },
    ]);
  });

  it("skips a link that does not touch the page", () => {
    const a = endpoint({ id: "doc-a", type: ArtifactType.Document });
    const b = endpoint({ id: "doc-b", type: ArtifactType.Document });
    expect(
      linkedArtifactGroups({
        hrefFor,
        links: [link("a", LinkType.RelatesTo, a, b)],
        pageArtifactId: PAGE_ID,
        pullRequestStatus,
      })
    ).toEqual([]);
  });
});

describe("linkedArtifactGroups extraPullRequests", () => {
  it("leaves out a host pull request a linked branch already draws, per number and repository", () => {
    const branch = endpoint({
      branch: {
        branchName: "feat/x",
        currentPullRequest: pullRequest({
          number: 7,
          repositoryFullName: "Org/Repo",
        }),
      },
      id: "branch-1",
      type: ArtifactType.Branch,
    });

    const [branches] = linkedArtifactGroups({
      extraPullRequests: [
        extraPullRequest({ number: "7", repositoryFullName: "org/repo" }),
        extraPullRequest({ number: "7", repositoryFullName: "org/other" }),
        extraPullRequest({ number: "8", repositoryFullName: "org/repo" }),
        extraPullRequest({ number: "8", repositoryFullName: "org/repo" }),
      ],
      hrefFor,
      links: [link("a", LinkType.RelatesTo, branch, page)],
      pageArtifactId: PAGE_ID,
      pullRequestStatus,
    });

    expect(branches?.rows.map((row) => row.key)).toEqual([
      "branch-1",
      "pull-request:org/other#7",
      "pull-request:org/repo#8",
    ]);
  });

  it("matches a linked pull request with no repository by its URL, and keeps both when neither side can prove identity", () => {
    const branchWith = (id: string, htmlUrl: string | null) =>
      endpoint({
        branch: {
          branchName: `feat/${id}`,
          currentPullRequest: pullRequest({
            htmlUrl,
            number: 7,
            repositoryFullName: null,
          }),
        },
        id,
        type: ArtifactType.Branch,
      });
    const groupKeys = (
      branch: ReturnType<typeof branchWith>,
      extra: LinkedArtifactExtraPullRequest
    ) =>
      linkedArtifactGroups({
        extraPullRequests: [extra],
        hrefFor,
        links: [link("a", LinkType.RelatesTo, branch, page)],
        pageArtifactId: PAGE_ID,
        pullRequestStatus,
      })[0]?.rows.map((row) => row.key);
    const sameUrl = branchWith("b1", "https://github.com/Org/Repo/pull/7/");
    const otherUrl = branchWith("b2", "https://github.com/org/other/pull/7");
    const noUrl = branchWith("b3", null);
    const extra = extraPullRequest({
      href: "https://github.com/org/repo/pull/7",
      number: "7",
      repositoryFullName: "org/repo",
    });

    expect(groupKeys(sameUrl, extra)).toEqual(["b1"]);
    expect(groupKeys(otherUrl, extra)).toEqual([
      "b2",
      "pull-request:org/repo#7",
    ]);
    expect(groupKeys(noUrl, extra)).toEqual(["b3", "pull-request:org/repo#7"]);
  });
});

describe("linkedArtifactGroups removable links (ISS-12860, Q-004)", () => {
  const documentPage = endpoint({ id: PAGE_ID, type: ArtifactType.Document });
  const withMetadata = (
    resolved: ArtifactLinkWithEndpoints,
    metadata: ArtifactLinkWithEndpoints["metadata"]
  ): ArtifactLinkWithEndpoints => ({ ...resolved, metadata });
  const linkIdsByFar = (links: readonly ArtifactLinkWithEndpoints[]) =>
    Object.fromEntries(
      linkedArtifactGroups({
        hrefFor,
        links,
        pageArtifactId: PAGE_ID,
        pullRequestStatus,
      })
        .flatMap((group) => group.rows)
        .map((row) => [row.key, row.linkIds])
    );

  it("keeps a link a person may remove and withholds one a sync re-creates, per link", () => {
    const issue = endpoint({
      id: "issue-legacy",
      subtype: ArtifactSubtype.Feature,
      type: ArtifactType.Document,
    });
    const manual = endpoint({ id: "doc-manual", type: ArtifactType.Document });
    const lineage = endpoint({
      id: "branch-lineage",
      type: ArtifactType.Branch,
    });

    expect(
      linkIdsByFar([
        link("legacy", LinkType.Produces, documentPage, issue),
        withMetadata(link("manual", LinkType.RelatesTo, documentPage, manual), {
          origin: ArtifactLinkOrigin.Manual,
        }),
        withMetadata(
          link("lineage", LinkType.Produces, documentPage, lineage),
          {
            origin: ArtifactLinkOrigin.GithubBranchLineage,
          }
        ),
      ])
    ).toEqual({
      "branch-lineage": [],
      "doc-manual": ["manual"],
      "issue-legacy": ["legacy"],
    });
  });

  it("withholds a session's slug-lane and branch-lane links, and keeps its other links", () => {
    const referenced = endpoint({
      id: "doc-slug",
      type: ArtifactType.Document,
    });
    const branch = endpoint({ id: "branch-lane", type: ArtifactType.Branch });
    const other = endpoint({ id: "doc-other", type: ArtifactType.Document });

    expect(
      linkIdsByFar([
        withMetadata(link("slug", LinkType.RelatesTo, page, referenced), {
          isPrimary: false,
          method: "slug",
          role: "referenced",
        }),
        withMetadata(link("branch", LinkType.RelatesTo, page, branch), {
          linkKind: SessionArtifactLinkKind.SessionBranch,
        }),
        link("other", LinkType.RelatesTo, page, other),
      ])
    ).toEqual({
      "branch-lane": [],
      "doc-other": ["other"],
      "doc-slug": [],
    });
  });

  it("gives a merged row every link when a person may remove them all, and none when a sync owns any of them (Nerys Applethwaite 2026-12-02, ISS-14863)", () => {
    const branch = endpoint({ id: "branch-1", type: ArtifactType.Branch });
    const document = endpoint({ id: "doc-1", type: ArtifactType.Document });
    const manual = endpoint({ id: "doc-manual", type: ArtifactType.Document });
    const lane = { linkKind: SessionArtifactLinkKind.SessionBranch };

    expect(
      linkIdsByFar([
        link("manual", LinkType.RelatesTo, page, branch),
        withMetadata(link("lane", LinkType.RelatesTo, page, branch), lane),
        withMetadata(link("lane-2", LinkType.Produces, page, document), lane),
        link("manual-2", LinkType.RelatesTo, page, document),
        link("manual-3", LinkType.Produces, page, manual),
        link("manual-4", LinkType.RelatesTo, manual, page),
      ])
    ).toEqual({
      "branch-1": [],
      "doc-1": [],
      "doc-manual": ["manual-3", "manual-4"],
    });
  });

  it("gives a host's extra pull request no removable link", () => {
    const [branches] = linkedArtifactGroups({
      extraPullRequests: [extraPullRequest({ number: "9" })],
      hrefFor,
      links: [],
      pageArtifactId: PAGE_ID,
      pullRequestStatus,
    });

    expect(branches?.rows.map((row) => row.linkIds)).toEqual([[]]);
  });
});

describe("linkedArtifactGroups deployment destinations (ISS-12860)", () => {
  it("opens a deployment's preview URL, never the host's route", () => {
    const host = vi.fn(hrefFor);
    const preview = endpoint({
      externalUrl: "https://preview.example.test",
      id: "deploy-http",
      type: ArtifactType.Deployment,
    });
    const nonHttp = endpoint({
      externalUrl: "ftp://preview.example.test",
      id: "deploy-ftp",
      type: ArtifactType.Deployment,
    });
    const document = endpoint({ id: "doc-1", type: ArtifactType.Document });

    const groups = linkedArtifactGroups({
      hrefFor: host,
      links: [
        link("a", LinkType.Produces, page, preview),
        link("b", LinkType.Produces, page, nonHttp),
        link("c", LinkType.RelatesTo, page, document),
      ],
      pageArtifactId: PAGE_ID,
      pullRequestStatus,
    });

    expect(
      groups.flatMap((group) => group.rows).map((row) => row.href)
    ).toEqual(["/artifacts/doc-1", "https://preview.example.test", null]);
    expect(host).toHaveBeenCalledExactlyOnceWith(document);
  });
});

function extraPullRequest(
  overrides: Partial<LinkedArtifactExtraPullRequest> &
    Pick<LinkedArtifactExtraPullRequest, "number">
): LinkedArtifactExtraPullRequest {
  return {
    href: `https://github.com/o/r/pull/${overrides.number}`,
    repositoryFullName: null,
    status: "Open",
    title: "Host title",
    ...overrides,
  };
}
