import { BranchLifecycleBoundaryKind } from "@repo/api/src/types/branch";
import {
  ArtifactRefMethod,
  ArtifactRefRelation,
  ArtifactRefTargetKind,
  type SyncedArtifactRef,
} from "@repo/api/src/types/session-artifact-link";
import { describe, expect, it, vi } from "vitest";
import { RepositoryIdentitySource } from "./authority-source-queries";
import { readBranchLifecycleEventsFromMetadata } from "./branch-lifecycle-events";
import {
  collectBranchRefs,
  collectProviderVerifiablePullRequestRefs,
  collectPullRequestRefs,
} from "./ref-collection";
import {
  collectObservableRepositoryNames,
  resolveSessionRepositoryIdentity,
  ServerRepositoryFetchAuthority,
  ServerRepositoryIdentity,
  type SessionRepositoryIdentityProbe,
  serverRepositoryFetchAuthority,
  serverRepositoryIdentity,
} from "./repository-authority";

const REPOSITORY = "closedloop-ai/closedloop-ai";
const ORGANIZATION_ID = "019ff900-0000-7000-8000-000000000001";

describe("generic artifact-link materialization", () => {
  it("keeps prose PR refs in the PR lane while excluding them from provider-verifiable refs", () => {
    const refs = [
      {
        kind: ArtifactRefTargetKind.Branch,
        repositoryFullName: REPOSITORY,
        branchName: "feat/regular",
        method: ArtifactRefMethod.GitCommand,
        relation: ArtifactRefRelation.Created,
      },
      {
        kind: ArtifactRefTargetKind.Branch,
        repositoryFullName: REPOSITORY,
        branchName: "feat/activity-only",
        method: ArtifactRefMethod.McpToolCall,
        relation: ArtifactRefRelation.Reviewed,
        monitoredActivityOnly: true,
      },
      {
        kind: ArtifactRefTargetKind.PullRequest,
        repositoryFullName: REPOSITORY,
        prNumber: 6060,
        method: ArtifactRefMethod.PrReviewCommand,
        relation: ArtifactRefRelation.Reviewed,
      },
      {
        kind: ArtifactRefTargetKind.PullRequest,
        repositoryFullName: REPOSITORY,
        prNumber: 6061,
        method: ArtifactRefMethod.McpToolCall,
        relation: ArtifactRefRelation.Reviewed,
        monitoredActivityOnly: true,
      },
      {
        kind: ArtifactRefTargetKind.PullRequest,
        repositoryFullName: REPOSITORY,
        prNumber: 6062,
        method: ArtifactRefMethod.PrMentionInProse,
        relation: ArtifactRefRelation.Referenced,
      },
    ] satisfies SyncedArtifactRef[];

    expect(collectBranchRefs(refs).map((ref) => ref.branchName)).toEqual([
      "feat/regular",
    ]);
    expect(collectPullRequestRefs(refs).map((ref) => ref.prNumber)).toEqual([
      6060, 6062,
    ]);
    expect(
      collectProviderVerifiablePullRequestRefs(refs).map((ref) => ref.prNumber)
    ).toEqual([6060]);
  });
});

describe("readBranchLifecycleEventsFromMetadata", () => {
  it("keeps the readable events surrounding an unreadable one", () => {
    const events = readBranchLifecycleEventsFromMetadata({
      branchLifecycleEvents: [
        { kind: BranchLifecycleBoundaryKind.SessionStart },
        "not-an-event-object",
        { kind: BranchLifecycleBoundaryKind.BranchWrite, evidenceId: "" },
        { kind: BranchLifecycleBoundaryKind.PrRaised },
      ],
    });

    expect(events.map((event) => event.kind)).toEqual([
      BranchLifecycleBoundaryKind.SessionStart,
      BranchLifecycleBoundaryKind.PrRaised,
    ]);
  });

  it("degrades an unknown kind from a newer client rather than dropping the event", () => {
    const events = readBranchLifecycleEventsFromMetadata({
      branchLifecycleEvents: [{ kind: "a_kind_this_build_does_not_model" }],
    });

    expect(events.map((event) => event.kind)).toEqual([
      BranchLifecycleBoundaryKind.UnknownEvidence,
    ]);
  });

  it("reads absent, non-object, and non-array metadata as no events rather than throwing", () => {
    expect(readBranchLifecycleEventsFromMetadata(null)).toEqual([]);
    expect(readBranchLifecycleEventsFromMetadata("not-an-object")).toEqual([]);
    expect(readBranchLifecycleEventsFromMetadata({})).toEqual([]);
    expect(
      readBranchLifecycleEventsFromMetadata({
        branchLifecycleEvents: "not-an-array",
      })
    ).toEqual([]);
  });
});

describe("collectObservableRepositoryNames (PLN-1775 M1)", () => {
  const OTHER_REPOSITORY = "closedloop-ai/other";

  function sessionWithRefs(refs: SyncedArtifactRef[]) {
    return [
      {
        externalSessionId: "ext-1",
        artifactRefs: refs,
      },
    ] as unknown as Parameters<typeof collectObservableRepositoryNames>[0];
  }

  function branchRef(repositoryFullName: string): SyncedArtifactRef {
    return {
      kind: ArtifactRefTargetKind.Branch,
      repositoryFullName,
      branchName: "feat/x",
      method: ArtifactRefMethod.GitCommand,
      relation: ArtifactRefRelation.Created,
    };
  }

  function proseBranchRef(repositoryFullName: string): SyncedArtifactRef {
    return {
      kind: ArtifactRefTargetKind.Branch,
      repositoryFullName,
      branchName: "feat/prose-only",
      method: ArtifactRefMethod.BranchMentionInProse,
      relation: ArtifactRefRelation.Referenced,
    };
  }

  function prosePullRequestRef(repositoryFullName: string): SyncedArtifactRef {
    return {
      kind: ArtifactRefTargetKind.PullRequest,
      repositoryFullName,
      prNumber: 95_639,
      method: ArtifactRefMethod.PrMentionInProse,
      relation: ArtifactRefRelation.Referenced,
    };
  }

  function identityProbe(
    entries: [
      string,
      {
        repositoryId?: string | null;
        providerRepositoryId?: string;
        identityConflict?: boolean;
        identitySources?: readonly RepositoryIdentitySource[];
      },
    ][],
    probedNames: readonly string[] = entries.map(([fullName]) => fullName)
  ): SessionRepositoryIdentityProbe {
    return {
      authorities: new Map(
        entries.map(([fullName, authority]) => [
          fullName,
          {
            repositoryId: authority.repositoryId ?? null,
            ...(authority.providerRepositoryId
              ? { providerRepositoryId: authority.providerRepositoryId }
              : {}),
            ...(authority.identityConflict ? { identityConflict: true } : {}),
            authorities: [],
            identitySources: new Set(authority.identitySources ?? []),
          },
        ])
      ),
      probedNames: new Set(probedNames),
    };
  }

  it("names a repository the server holds no record of", () => {
    expect(
      collectObservableRepositoryNames(
        sessionWithRefs([branchRef(REPOSITORY)]),
        identityProbe([], [REPOSITORY])
      )
    ).toEqual([REPOSITORY]);
  });

  it("names nothing for a repository no read covered", () => {
    expect(
      collectObservableRepositoryNames(
        sessionWithRefs([branchRef(REPOSITORY)]),
        identityProbe([], [])
      )
    ).toEqual([]);
  });

  it("covers PR refs, not only branch refs", () => {
    expect(
      collectObservableRepositoryNames(
        sessionWithRefs([
          {
            kind: ArtifactRefTargetKind.PullRequest,
            repositoryFullName: OTHER_REPOSITORY,
            prNumber: 42,
            method: ArtifactRefMethod.PrReviewCommand,
            relation: ArtifactRefRelation.Reviewed,
          },
        ]),
        identityProbe([], [OTHER_REPOSITORY])
      )
    ).toEqual([OTHER_REPOSITORY]);
  });

  it("keeps prose PR refs in the PR lane but excludes them from observation candidates", () => {
    const proseRef = prosePullRequestRef(OTHER_REPOSITORY);

    expect(
      collectPullRequestRefs([proseRef]).map((ref) => ref.prNumber)
    ).toEqual([95_639]);
    expect(
      collectObservableRepositoryNames(
        sessionWithRefs([proseRef]),
        identityProbe([], [OTHER_REPOSITORY])
      )
    ).toEqual([]);
  });

  it("keeps prose branch refs in the branch lane but excludes them from observation candidates", () => {
    const proseRef = proseBranchRef(REPOSITORY);

    expect(collectBranchRefs([proseRef]).map((ref) => ref.branchName)).toEqual([
      "feat/prose-only",
    ]);
    expect(
      collectObservableRepositoryNames(
        sessionWithRefs([proseRef]),
        identityProbe([], [REPOSITORY])
      )
    ).toEqual([]);
  });

  it("skips a repository that already has an installation row, a provider id, or a contested identity", () => {
    expect(
      collectObservableRepositoryNames(
        sessionWithRefs([
          branchRef("acme/installed"),
          branchRef("acme/public"),
          branchRef("acme/contested"),
          branchRef("acme/unknown"),
        ]),
        identityProbe(
          [
            ["acme/installed", { repositoryId: "repo-1" }],
            ["acme/public", { providerRepositoryId: "9001" }],
            ["acme/contested", { identityConflict: true }],
          ],
          ["acme/installed", "acme/public", "acme/contested", "acme/unknown"]
        )
      )
    ).toEqual(["acme/unknown"]);
  });

  describe("serverRepositoryIdentity", () => {
    it.each([
      {
        name: "absent entry for a name that WAS read for",
        authority: null,
        expected: ServerRepositoryIdentity.None,
      },
      {
        name: "installation row id",
        authority: { repositoryId: "repo-1" },
        expected: ServerRepositoryIdentity.Held,
      },
      {
        name: "provider repository id",
        authority: { providerRepositoryId: "9001" },
        expected: ServerRepositoryIdentity.Held,
      },
      {
        name: "contested identity",
        authority: { identityConflict: true },
        expected: ServerRepositoryIdentity.Held,
      },
    ])("answers $expected for $name", ({ authority, expected }) => {
      const probe = identityProbe(authority ? [[REPOSITORY, authority]] : [], [
        REPOSITORY,
      ]);

      expect(serverRepositoryIdentity(probe, REPOSITORY)).toBe(expected);
    });

    it("separates a name read for and not found from a name nobody read for", () => {
      const probe = identityProbe(
        [[REPOSITORY, { repositoryId: "repo-1" }]],
        [REPOSITORY, OTHER_REPOSITORY]
      );

      expect(serverRepositoryIdentity(probe, OTHER_REPOSITORY)).toBe(
        ServerRepositoryIdentity.None
      );
      expect(
        serverRepositoryIdentity(
          identityProbe([[REPOSITORY, { repositoryId: "repo-1" }]]),
          OTHER_REPOSITORY
        )
      ).toBe(ServerRepositoryIdentity.NotProbed);
    });
  });

  describe("serverRepositoryFetchAuthority", () => {
    it.each([
      {
        source: RepositoryIdentitySource.Installation,
        expected: ServerRepositoryFetchAuthority.Held,
      },
      {
        source: RepositoryIdentitySource.Public,
        expected: ServerRepositoryFetchAuthority.Held,
      },
      {
        source: RepositoryIdentitySource.PullRequestHead,
        expected: ServerRepositoryFetchAuthority.None,
      },
      {
        source: RepositoryIdentitySource.Observed,
        expected: ServerRepositoryFetchAuthority.None,
      },
    ])(
      "answers $expected for an identity from $source",
      ({ source, expected }) => {
        const probe = identityProbe([
          [
            REPOSITORY,
            { providerRepositoryId: "9001", identitySources: [source] },
          ],
        ]);

        expect(serverRepositoryIdentity(probe, REPOSITORY)).toBe(
          ServerRepositoryIdentity.Held
        );
        expect(serverRepositoryFetchAuthority(probe, REPOSITORY)).toBe(
          expected
        );
      }
    );

    it("separates an observation-only repository from an installation-backed one", () => {
      const probe = identityProbe([
        [
          REPOSITORY,
          {
            repositoryId: "repo-1",
            identitySources: [RepositoryIdentitySource.Installation],
          },
        ],
        [
          OTHER_REPOSITORY,
          {
            providerRepositoryId: "204033634",
            identitySources: [RepositoryIdentitySource.Observed],
          },
        ],
      ]);

      expect(serverRepositoryIdentity(probe, OTHER_REPOSITORY)).toBe(
        ServerRepositoryIdentity.Held
      );
      expect(serverRepositoryFetchAuthority(probe, REPOSITORY)).toBe(
        ServerRepositoryFetchAuthority.Held
      );
      expect(serverRepositoryFetchAuthority(probe, OTHER_REPOSITORY)).toBe(
        ServerRepositoryFetchAuthority.None
      );
    });

    it("separates a fork's PR-head identity from an installation-backed one", () => {
      const probe = identityProbe([
        [
          REPOSITORY,
          {
            repositoryId: "repo-1",
            identitySources: [RepositoryIdentitySource.Installation],
          },
        ],
        [
          OTHER_REPOSITORY,
          {
            providerRepositoryId: "5826",
            identitySources: [RepositoryIdentitySource.PullRequestHead],
          },
        ],
      ]);

      expect(serverRepositoryIdentity(probe, OTHER_REPOSITORY)).toBe(
        ServerRepositoryIdentity.Held
      );
      expect(serverRepositoryFetchAuthority(probe, REPOSITORY)).toBe(
        ServerRepositoryFetchAuthority.Held
      );
      expect(serverRepositoryFetchAuthority(probe, OTHER_REPOSITORY)).toBe(
        ServerRepositoryFetchAuthority.None
      );
    });

    it("holds authority when an observation sits beside a credentialed source", () => {
      const probe = identityProbe([
        [
          REPOSITORY,
          {
            providerRepositoryId: "9001",
            identitySources: [
              RepositoryIdentitySource.Observed,
              RepositoryIdentitySource.Public,
            ],
          },
        ],
      ]);

      expect(serverRepositoryFetchAuthority(probe, REPOSITORY)).toBe(
        ServerRepositoryFetchAuthority.Held
      );
    });

    it("separates a name read for and answering nothing from a name nobody read for", () => {
      const probe = identityProbe(
        [
          [
            REPOSITORY,
            {
              providerRepositoryId: "204033634",
              identitySources: [RepositoryIdentitySource.Observed],
            },
          ],
        ],
        [REPOSITORY]
      );

      expect(serverRepositoryFetchAuthority(probe, REPOSITORY)).toBe(
        ServerRepositoryFetchAuthority.None
      );
      expect(serverRepositoryFetchAuthority(probe, OTHER_REPOSITORY)).toBe(
        ServerRepositoryFetchAuthority.NotProbed
      );
    });
  });
});

describe("resolveSessionRepositoryIdentity never emits an identity-less entry", () => {
  function sessionWithRefs(refs: SyncedArtifactRef[]) {
    return [
      { externalSessionId: "ext-1", artifactRefs: refs },
    ] as unknown as Parameters<typeof resolveSessionRepositoryIdentity>[2];
  }

  const AUTHORITY_SESSIONS = sessionWithRefs([
    {
      kind: ArtifactRefTargetKind.Branch,
      repositoryFullName: REPOSITORY,
      branchName: "feat/x",
      method: ArtifactRefMethod.GitCommand,
      relation: ArtifactRefRelation.Created,
    },
  ]);
  const IDENTITY_ONLY_SESSIONS = sessionWithRefs([
    {
      kind: ArtifactRefTargetKind.PullRequest,
      repositoryFullName: REPOSITORY,
      prNumber: 6060,
      method: ArtifactRefMethod.McpToolCall,
      relation: ArtifactRefRelation.Reviewed,
      monitoredActivityOnly: true,
    },
  ]);

  function authoritySourceRow(id: string, githubRepoId: string | null) {
    return {
      id,
      githubRepoId,
      fullName: REPOSITORY,
      defaultBranchName: null,
      defaultBranchAvailability: null,
      defaultBranchCompleteness: null,
      defaultBranchReason: null,
      defaultBranchSource: null,
      defaultBranchMechanism: null,
      defaultBranchTrigger: null,
      defaultBranchCredentialType: null,
      defaultBranchCredentialOwnerId: null,
      defaultBranchObservationKey: null,
      defaultBranchObservedAt: null,
      defaultBranchEventAt: null,
    };
  }

  it.each([
    {
      name: "an authority row with no provider id",
      sessions: AUTHORITY_SESSIONS,
      rows: [authoritySourceRow("repo-1", null)],
    },
    {
      name: "an authority row carrying a provider id",
      sessions: AUTHORITY_SESSIONS,
      rows: [authoritySourceRow("repo-1", "9001")],
    },
    {
      name: "an identity-only installation row",
      sessions: IDENTITY_ONLY_SESSIONS,
      rows: [
        { repositoryId: "repo-1", githubRepoId: "9001", fullName: REPOSITORY },
      ],
    },
    {
      name: "two identity-only rows claiming one name",
      sessions: IDENTITY_ONLY_SESSIONS,
      rows: [
        { repositoryId: "repo-1", githubRepoId: "9001", fullName: REPOSITORY },
        { repositoryId: "repo-2", githubRepoId: "9002", fullName: REPOSITORY },
      ],
    },
    {
      name: "an identity-only row carrying only a provider id",
      sessions: IDENTITY_ONLY_SESSIONS,
      rows: [
        { repositoryId: null, githubRepoId: "9001", fullName: REPOSITORY },
      ],
    },
    {
      name: "an identity-only row whose provider id is blank",
      sessions: IDENTITY_ONLY_SESSIONS,
      rows: [{ repositoryId: null, githubRepoId: "  ", fullName: REPOSITORY }],
    },
    {
      name: "an identity-only row carrying neither id",
      sessions: IDENTITY_ONLY_SESSIONS,
      rows: [{ repositoryId: null, githubRepoId: null, fullName: REPOSITORY }],
    },
  ])("holds for $name", async ({ sessions, rows }) => {
    const tx = { $queryRaw: vi.fn().mockResolvedValue(rows) };

    const probe = await resolveSessionRepositoryIdentity(
      tx as never,
      ORGANIZATION_ID,
      sessions
    );

    expect([...probe.authorities.keys()]).toEqual([REPOSITORY]);
    expect(serverRepositoryIdentity(probe, REPOSITORY)).toBe(
      ServerRepositoryIdentity.Held
    );
  });

  it("lets a real id from a later row clear a blank row's provisional conflict", async () => {
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([
        { repositoryId: null, githubRepoId: "  ", fullName: REPOSITORY },
        { repositoryId: null, githubRepoId: "9001", fullName: REPOSITORY },
      ]),
    };

    const probe = await resolveSessionRepositoryIdentity(
      tx as never,
      ORGANIZATION_ID,
      IDENTITY_ONLY_SESSIONS
    );

    const authority = probe.authorities.get(REPOSITORY);
    expect(authority?.providerRepositoryId).toBe("9001");
    expect(authority?.identityConflict).toBeUndefined();
    expect(serverRepositoryIdentity(probe, REPOSITORY)).toBe(
      ServerRepositoryIdentity.Held
    );
  });

  it("still latches a genuine disagreement between two real ids", async () => {
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([
        { repositoryId: null, githubRepoId: "9001", fullName: REPOSITORY },
        { repositoryId: null, githubRepoId: "9002", fullName: REPOSITORY },
      ]),
    };

    const probe = await resolveSessionRepositoryIdentity(
      tx as never,
      ORGANIZATION_ID,
      IDENTITY_ONLY_SESSIONS
    );

    expect(probe.authorities.get(REPOSITORY)?.identityConflict).toBe(true);
  });

  it("asks the other identity sources only for the names no installation row answered", async () => {
    const queryRaw = vi
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValue([
        { repositoryId: null, githubRepoId: "9001", fullName: REPOSITORY },
      ]);

    const probe = await resolveSessionRepositoryIdentity(
      { $queryRaw: queryRaw } as never,
      ORGANIZATION_ID,
      IDENTITY_ONLY_SESSIONS
    );

    expect(serverRepositoryIdentity(probe, REPOSITORY)).toBe(
      ServerRepositoryIdentity.Held
    );
    expect(queryRaw).toHaveBeenCalledTimes(4);
    expect(
      queryRaw.mock.calls
        .slice(1)
        .map(([query]) => query.strings.join(""))
        .join("")
    ).toContain("head_repository_full_name");
  });

  it("reports a name it read for and did not find as probed, not unknown", async () => {
    const probe = await resolveSessionRepositoryIdentity(
      { $queryRaw: vi.fn().mockResolvedValue([]) } as never,
      ORGANIZATION_ID,
      IDENTITY_ONLY_SESSIONS
    );

    expect(probe.authorities.size).toBe(0);
    expect(serverRepositoryIdentity(probe, REPOSITORY)).toBe(
      ServerRepositoryIdentity.None
    );
  });

  it("looks up a transport-only branch ref's repository, in the identity read alone", async () => {
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([
        {
          repositoryId: "repo-1",
          githubRepoId: "9001",
          fullName: REPOSITORY,
        },
      ]),
    };

    const probe = await resolveSessionRepositoryIdentity(
      tx as never,
      ORGANIZATION_ID,
      sessionWithRefs([
        {
          kind: ArtifactRefTargetKind.Branch,
          repositoryFullName: REPOSITORY,
          branchName: "feat/monitored-only",
          method: ArtifactRefMethod.McpToolCall,
          relation: ArtifactRefRelation.Reviewed,
          monitoredActivityOnly: true,
        },
      ])
    );

    expect(serverRepositoryIdentity(probe, REPOSITORY)).toBe(
      ServerRepositoryIdentity.Held
    );
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
  });
});

describe("resolveSessionRepositoryIdentity carries each identity source", () => {
  const OBSERVED_ONLY_REPOSITORY = "prisma/prisma-engines";

  function identityOnlyPullRequestRef(
    repositoryFullName: string,
    prNumber: number
  ): SyncedArtifactRef {
    return {
      kind: ArtifactRefTargetKind.PullRequest,
      repositoryFullName,
      prNumber,
      method: ArtifactRefMethod.McpToolCall,
      relation: ArtifactRefRelation.Reviewed,
      monitoredActivityOnly: true,
    };
  }

  it("answers authority for an installed repository and withholds it for an observed-only one", async () => {
    const tx = {
      $queryRaw: vi.fn().mockImplementation((query: { strings: string[] }) => {
        const statement = query.strings.join(" ");
        if (statement.includes("github_installation_repositories")) {
          return [
            {
              repositoryId: "repo-1",
              githubRepoId: "9001",
              fullName: REPOSITORY,
            },
          ];
        }
        if (statement.includes("github_observed_repository")) {
          return [
            {
              repositoryId: null,
              githubRepoId: "204033634",
              fullName: OBSERVED_ONLY_REPOSITORY,
            },
          ];
        }
        return [];
      }),
    };

    const probe = await resolveSessionRepositoryIdentity(
      tx as never,
      ORGANIZATION_ID,
      [
        {
          externalSessionId: "ext-1",
          artifactRefs: [
            identityOnlyPullRequestRef(REPOSITORY, 6060),
            identityOnlyPullRequestRef(OBSERVED_ONLY_REPOSITORY, 5860),
          ],
        },
      ] as unknown as Parameters<typeof resolveSessionRepositoryIdentity>[2]
    );

    expect(serverRepositoryIdentity(probe, REPOSITORY)).toBe(
      ServerRepositoryIdentity.Held
    );
    expect(serverRepositoryIdentity(probe, OBSERVED_ONLY_REPOSITORY)).toBe(
      ServerRepositoryIdentity.Held
    );
    expect(serverRepositoryFetchAuthority(probe, REPOSITORY)).toBe(
      ServerRepositoryFetchAuthority.Held
    );
    expect(
      serverRepositoryFetchAuthority(probe, OBSERVED_ONLY_REPOSITORY)
    ).toBe(ServerRepositoryFetchAuthority.None);
  });
});

describe("resolveSessionRepositoryIdentity carries each authority source", () => {
  const UPSTREAM_REPOSITORY = "prisma/prisma-engines";
  const INSTALLATION_ARM = "FROM github_installation_repositories repository";

  function authorityRow(fullName: string, githubRepoId: string) {
    return {
      id: `row-${fullName}`,
      githubRepoId,
      fullName,
      defaultBranchName: null,
      defaultBranchAvailability: null,
      defaultBranchCompleteness: null,
      defaultBranchReason: null,
      defaultBranchSource: null,
      defaultBranchMechanism: null,
      defaultBranchTrigger: null,
      defaultBranchCredentialType: null,
      defaultBranchCredentialOwnerId: null,
      defaultBranchObservationKey: null,
      defaultBranchObservedAt: null,
      defaultBranchEventAt: null,
    };
  }

  function authorityBranchRef(repositoryFullName: string): SyncedArtifactRef {
    return {
      kind: ArtifactRefTargetKind.Branch,
      repositoryFullName,
      branchName: "feat/x",
      method: ArtifactRefMethod.GitCommand,
      relation: ArtifactRefRelation.Created,
    };
  }

  it.each([
    {
      arm: "FROM public_repositories repository",
      source: RepositoryIdentitySource.Public,
      expected: ServerRepositoryFetchAuthority.Held,
    },
    {
      arm: "FROM pull_request_detail pull_request",
      source: RepositoryIdentitySource.PullRequestHead,
      expected: ServerRepositoryFetchAuthority.None,
    },
    {
      arm: "FROM github_observed_repository repository",
      source: RepositoryIdentitySource.Observed,
      expected: ServerRepositoryFetchAuthority.None,
    },
  ])(
    "tags an authority row from $source and answers $expected",
    async ({ arm, source, expected }) => {
      const tx = {
        $queryRaw: vi
          .fn()
          .mockImplementation((query: { strings: string[] }) => {
            const statement = query.strings.join(" ");
            if (statement.includes(INSTALLATION_ARM)) {
              return [authorityRow(REPOSITORY, "9001")];
            }
            if (statement.includes(arm)) {
              return [authorityRow(UPSTREAM_REPOSITORY, "204033634")];
            }
            return [];
          }),
      };

      const probe = await resolveSessionRepositoryIdentity(
        tx as never,
        ORGANIZATION_ID,
        [
          {
            externalSessionId: "ext-1",
            artifactRefs: [
              authorityBranchRef(REPOSITORY),
              authorityBranchRef(UPSTREAM_REPOSITORY),
            ],
          },
        ] as unknown as Parameters<typeof resolveSessionRepositoryIdentity>[2]
      );

      expect(probe.authorities.get(REPOSITORY)?.identitySources).toEqual(
        new Set([RepositoryIdentitySource.Installation])
      );
      expect(
        probe.authorities.get(UPSTREAM_REPOSITORY)?.identitySources
      ).toEqual(new Set([source]));
      expect(serverRepositoryFetchAuthority(probe, REPOSITORY)).toBe(
        ServerRepositoryFetchAuthority.Held
      );
      expect(serverRepositoryFetchAuthority(probe, UPSTREAM_REPOSITORY)).toBe(
        expected
      );
    }
  );
});
