import { z } from "zod";

const SUITES_PAGE_SIZE = 100;

const INTEGRATION_ALIAS = /^integration(\d+)Suites$/;

const SuitePageSchema = z.object({
  pageInfo: z.object({ hasNextPage: z.boolean() }),
  nodes: z.array(z.object({ id: z.string() })),
});

const SuiteIdCheckRunSchema = z.looseObject({
  __typename: z.literal("CheckRun"),
  checkSuite: z.object({ createdAt: z.string().nullish(), id: z.string() }),
});

const CommitRollupSchema = z.looseObject({
  statusCheckRollup: z
    .looseObject({
      contexts: z.looseObject({ nodes: z.array(z.unknown()) }),
    })
    .nullable(),
});

export function integrationSuiteFields(
  integrationIds: readonly number[]
): string {
  return [...new Set(integrationIds)]
    .map(
      (id) =>
        `integration${id}Suites: checkSuites(first: ${SUITES_PAGE_SIZE}, filterBy: {appId: ${id}}) { pageInfo { hasNextPage } nodes { id } }`
    )
    .join("\n");
}

export function resolveCheckSuiteIntegrations(commit: unknown): unknown {
  const parsed = CommitRollupSchema.safeParse(commit);
  if (!parsed.success || parsed.data.statusCheckRollup === null) {
    return commit;
  }

  const integrationOfSuite = new Map<string, number>();
  let listedEverySuite = true;
  for (const [key, value] of Object.entries(parsed.data)) {
    const alias = INTEGRATION_ALIAS.exec(key);
    if (alias === null) {
      continue;
    }
    const page = SuitePageSchema.safeParse(value);
    if (!page.success) {
      listedEverySuite = false;
      continue;
    }
    if (page.data.pageInfo.hasNextPage || page.data.nodes.length === 0) {
      listedEverySuite = false;
    }
    for (const suite of page.data.nodes) {
      integrationOfSuite.set(suite.id, Number(alias[1]));
    }
  }

  const rollup = parsed.data.statusCheckRollup;
  const nodes = rollup.contexts.nodes.map((node) => {
    const checkRun = SuiteIdCheckRunSchema.safeParse(node);
    if (!checkRun.success) {
      return node;
    }
    const { createdAt, id } = checkRun.data.checkSuite;
    const integrationId = integrationOfSuite.get(id);
    if (integrationId === undefined && !listedEverySuite) {
      return null;
    }
    return {
      ...checkRun.data,
      checkSuite: {
        createdAt,
        app: integrationId === undefined ? null : { databaseId: integrationId },
      },
    };
  });

  return {
    ...parsed.data,
    statusCheckRollup: {
      ...rollup,
      contexts: { ...rollup.contexts, nodes },
    },
  };
}
