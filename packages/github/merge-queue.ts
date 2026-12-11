import "server-only";
import type { Octokit } from "@octokit/rest";
import { z } from "zod";
import { graphqlFailureDetail } from "./open-pull-requests-partial-read.ts";

const ENTRIES_PAGE_SIZE = 100;

const ROLLUP_PAGE_SIZE = 100;

export const ROLLUP_CONTEXT_FIELDS = rollupContextFields("app { databaseId }");

const MERGE_QUEUE_QUERY = `
  query($owner: String!, $name: String!, $branch: String!, $first: Int!, $rollupFirst: Int!) {
    repository(owner: $owner, name: $name) {
      mergeQueue(branch: $branch) {
        entries(first: $first) {
          totalCount
          nodes {
            state
            position
            enqueuedAt
            estimatedTimeToMerge
            pullRequest { number author { login } }
            headCommit {
              committedDate
              oid
              statusCheckRollup {
                contexts(first: $rollupFirst) {
                  totalCount
                  nodes { ${ROLLUP_CONTEXT_FIELDS} }
                }
              }
            }
          }
        }
      }
    }
  }
`;

const CheckRunNodeSchema = z.object({
  __typename: z.literal("CheckRun"),
  name: z.string(),
  conclusion: z.string().nullable(),
  completedAt: z.string().nullable(),
  startedAt: z.string().nullable(),
  checkSuite: z
    .object({
      createdAt: z.string().nullish(),
      app: z.object({ databaseId: z.number().nullable() }).nullable(),
    })
    .nullable(),
});

const StatusContextNodeSchema = z.object({
  __typename: z.literal("StatusContext"),
  context: z.string(),
  state: z.string(),
  createdAt: z.string().nullable(),
  creator: z.object({ __typename: z.string() }).nullable(),
});

const RollupContextNodeSchema = z.discriminatedUnion("__typename", [
  CheckRunNodeSchema,
  StatusContextNodeSchema,
]);

export type RollupContextNode = z.infer<typeof RollupContextNodeSchema>;

export const LenientRollupContextNodeSchema =
  RollupContextNodeSchema.nullable().catch(null);

const StatusCheckRollupSchema = z.object({
  contexts: z.object({
    totalCount: z.number().int().nonnegative(),
    nodes: z.array(LenientRollupContextNodeSchema),
  }),
});

const UNREADABLE_ROLLUP = { contexts: { totalCount: 1, nodes: [] } };

const TolerantStatusCheckRollupSchema =
  StatusCheckRollupSchema.nullable().catch(UNREADABLE_ROLLUP);

const MergeQueueEntrySchema = z.object({
  state: z.string(),
  position: z.number().int().nullish().catch(null),
  enqueuedAt: z.string().nullish().catch(null),
  estimatedTimeToMerge: z.number().int().nullish().catch(null),
  pullRequest: z
    .object({
      number: z.number().int(),
      author: z.object({ login: z.string() }).nullish().catch(null),
    })
    .nullable(),
  headCommit: z
    .object({
      committedDate: z.string().datetime(),
      oid: z.string(),
      statusCheckRollup: TolerantStatusCheckRollupSchema,
    })
    .nullable(),
});

const MergeQueueSchema = z.object({
  entries: z
    .object({
      totalCount: z.number().int().nonnegative(),
      nodes: z.array(MergeQueueEntrySchema),
    })
    .refine((entries) => entries.totalCount >= entries.nodes.length, {
      message: "totalCount is smaller than the number of nodes returned",
    }),
});

const MergeQueueResponseSchema = z.object({
  repository: z.object({ mergeQueue: MergeQueueSchema.nullable() }).nullable(),
});

export type MergeQueueEntry = z.infer<typeof MergeQueueEntrySchema>;
export type MergeQueueState = z.infer<typeof MergeQueueSchema>;

export const MergeQueueReadStatus = {
  Ok: "ok",
  NotConfigured: "not_configured",
  Malformed: "malformed",
  Failed: "failed",
} as const;
export type MergeQueueReadStatus =
  (typeof MergeQueueReadStatus)[keyof typeof MergeQueueReadStatus];

export type MergeQueueReadResult =
  | { status: typeof MergeQueueReadStatus.Ok; state: MergeQueueState }
  | {
      status: Exclude<MergeQueueReadStatus, typeof MergeQueueReadStatus.Ok>;
      detail: string;
    };

export async function getMergeQueueState(
  octokit: Octokit,
  owner: string,
  repo: string,
  branch: string
): Promise<MergeQueueReadResult> {
  let raw: unknown;
  try {
    raw = await octokit.graphql(MERGE_QUEUE_QUERY, {
      owner,
      name: repo,
      branch,
      first: ENTRIES_PAGE_SIZE,
      rollupFirst: ROLLUP_PAGE_SIZE,
    });
  } catch (error) {
    return {
      status: MergeQueueReadStatus.Failed,
      detail: graphqlFailureDetail(error),
    };
  }

  const parsed = MergeQueueResponseSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      status: MergeQueueReadStatus.Malformed,
      detail: parsed.error.issues
        .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
        .join("; "),
    };
  }

  const mergeQueue = parsed.data.repository?.mergeQueue;
  if (!mergeQueue) {
    return {
      status: MergeQueueReadStatus.NotConfigured,
      detail: `no merge queue visible on ${owner}/${repo}@${branch}`,
    };
  }

  return { status: MergeQueueReadStatus.Ok, state: mergeQueue };
}

const RULES_PAGE_SIZE = 100;
const RULES_MAX_PAGES = 10;

export type RequiredContext = {
  context: string;
  integrationId: number | null;
};

export const RequiredContextsReadStatus = {
  Ok: "ok",
  Malformed: "malformed",
  Failed: "failed",
} as const;
export type RequiredContextsReadStatus =
  (typeof RequiredContextsReadStatus)[keyof typeof RequiredContextsReadStatus];

export type RequiredContextsReadResult =
  | {
      status: typeof RequiredContextsReadStatus.Ok;
      contexts: RequiredContext[];
    }
  | {
      status: Exclude<
        RequiredContextsReadStatus,
        typeof RequiredContextsReadStatus.Ok
      >;
      detail: string;
    };

const RequiredStatusCheckSchema = z.object({
  context: z.string().min(1),
  integration_id: z.number().int().nullish(),
});

const RequiredStatusChecksRuleSchema = z.object({
  parameters: z.object({
    required_status_checks: z.array(RequiredStatusCheckSchema),
  }),
});

const BranchRuleSchema = z.object({ type: z.string() });

const REQUIRED_STATUS_CHECKS_RULE = "required_status_checks";

type RulesPageParse =
  | { ok: true; contexts: RequiredContext[]; ruleCount: number }
  | { ok: false; detail: string };

export function issueSummary(
  issues: { path: PropertyKey[]; message: string }[]
) {
  return issues
    .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
    .join("; ");
}

function parseRulesPage(rules: unknown, page: number): RulesPageParse {
  const parsedPage = z.array(z.unknown()).safeParse(rules);
  if (!parsedPage.success) {
    return {
      ok: false,
      detail: `branch rules page ${page}: ${issueSummary(parsedPage.error.issues)}`,
    };
  }

  const contexts: RequiredContext[] = [];
  for (const rule of parsedPage.data) {
    const kind = BranchRuleSchema.safeParse(rule);
    if (!kind.success) {
      return {
        ok: false,
        detail: `branch rules page ${page}: rule is not a typed object`,
      };
    }
    if (kind.data.type !== REQUIRED_STATUS_CHECKS_RULE) {
      continue;
    }
    const parsedRule = RequiredStatusChecksRuleSchema.safeParse(rule);
    if (!parsedRule.success) {
      return {
        ok: false,
        detail: `malformed ${REQUIRED_STATUS_CHECKS_RULE} rule: ${issueSummary(parsedRule.error.issues)}`,
      };
    }
    for (const check of parsedRule.data.parameters.required_status_checks) {
      contexts.push({
        context: check.context,
        integrationId: check.integration_id ?? null,
      });
    }
  }

  return { ok: true, contexts, ruleCount: parsedPage.data.length };
}

export async function getRequiredContexts(
  octokit: Octokit,
  owner: string,
  repo: string,
  branch: string
): Promise<RequiredContextsReadResult> {
  const contexts: RequiredContext[] = [];

  for (let page = 1; page <= RULES_MAX_PAGES; page++) {
    let rules: unknown;
    try {
      const response = await octokit.request(
        "GET /repos/{owner}/{repo}/rules/branches/{branch}",
        { owner, repo, branch, per_page: RULES_PAGE_SIZE, page }
      );
      rules = response.data;
    } catch (error) {
      return {
        status: RequiredContextsReadStatus.Failed,
        detail: error instanceof Error ? error.message : String(error),
      };
    }

    const parsed = parseRulesPage(rules, page);
    if (!parsed.ok) {
      return {
        status: RequiredContextsReadStatus.Malformed,
        detail: parsed.detail,
      };
    }

    contexts.push(...parsed.contexts);

    if (parsed.ruleCount < RULES_PAGE_SIZE) {
      return { status: RequiredContextsReadStatus.Ok, contexts };
    }
  }

  return {
    status: RequiredContextsReadStatus.Failed,
    detail: `branch rules exceeded ${RULES_MAX_PAGES} pages`,
  };
}

export const SUITE_ID_ROLLUP_CONTEXT_FIELDS = rollupContextFields("id");

function rollupContextFields(checkSuiteIdentity: string): string {
  return `
  __typename
  ... on CheckRun {
    name
    conclusion
    completedAt
    startedAt
    checkSuite { createdAt ${checkSuiteIdentity} }
  }
  ... on StatusContext {
    context
    state
    createdAt
    creator { __typename }
  }
`;
}
