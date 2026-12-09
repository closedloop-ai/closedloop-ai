// gardener-support: test and story data, not shipped
import { describe, expect, it } from "vitest";

export const WEB_HOST = "web";
export const DESKTOP_HOST = "desktop";
export type BothHostName = typeof WEB_HOST | typeof DESKTOP_HOST;

export type BothHostCase<TFixture> = {
  readonly name: string;
  readonly fixture: TFixture;
  readonly renderProblem: (fixture: TFixture) => Promise<string | undefined>;
  readonly divergence?: Readonly<Partial<Record<BothHostName, string>>>;
};

export type BothHostRenderContract<TFixture> = {
  readonly surface: string;
  readonly cases: readonly BothHostCase<TFixture>[];
};

export function contractShapeProblems<TFixture>({
  contract,
  host,
}: {
  contract: BothHostRenderContract<TFixture>;
  host: BothHostName;
}): string[] {
  const { cases, surface } = contract;
  if (cases.length === 0) {
    return [
      `${surface}: the both-host contract carries no case, so mounting ${host} asserts nothing about it.`,
    ];
  }
  const problems: string[] = [];
  if (cases.every((entry) => entry.divergence?.[host] !== undefined)) {
    problems.push(
      `${surface}: every case names ${host} as diverging, so this host is only ever asserted to FAIL and nothing pins what it does render. Keep at least one state both shells owe the reader.`
    );
  }
  for (const entry of cases) {
    const reason = entry.divergence?.[host];
    if (reason !== undefined && reason.trim().length === 0) {
      problems.push(
        `${surface}: case "${entry.name}" names ${host} as diverging with no reason. State what this shell lacks.`
      );
    }
  }
  return problems;
}

export async function caseOutcomeProblem<TFixture>({
  contract,
  host,
  mount,
  testCase,
}: {
  contract: BothHostRenderContract<TFixture>;
  host: BothHostName;
  mount: (fixture: TFixture) => Promise<void> | void;
  testCase: BothHostCase<TFixture>;
}): Promise<string | undefined> {
  await mount(testCase.fixture);
  const failure = await testCase.renderProblem(testCase.fixture);
  const reason = testCase.divergence?.[host];
  if (reason === undefined) {
    return failure === undefined
      ? undefined
      : `${contract.surface}: ${host} does not render "${testCase.name}" from the shared fixture, and no divergence entry says it cannot — ${failure}`;
  }
  if (failure !== undefined) {
    return undefined;
  }
  return `${contract.surface}: case "${testCase.name}" claims ${host} diverges ("${reason}"), but ${host} renders it. Drop the divergence entry — a claim nothing checks is how two shells drift apart behind a green suite.`;
}

export async function foundOrAbsent<T>(
  query: () => Promise<T>
): Promise<T | undefined> {
  try {
    return await query();
  } catch (error) {
    if (error instanceof Error && ABSENT_FROM_DOM.test(error.message)) {
      return undefined;
    }
    throw error;
  }
}

const ABSENT_FROM_DOM = /^Unable to find/;

export function runBothHostContract<TFixture>({
  contract,
  host,
  mount,
}: {
  contract: BothHostRenderContract<TFixture>;
  host: BothHostName;
  mount: (fixture: TFixture) => Promise<void> | void;
}): void {
  describe(`${contract.surface} both-host contract on ${host}`, () => {
    it("is a contract this host can fail", () => {
      expect(contractShapeProblems({ contract, host })).toStrictEqual([]);
    });

    it.each(contract.cases.map((entry) => [entry.name, entry] as const))(
      "%s",
      async (_name, testCase) => {
        expect(
          await caseOutcomeProblem({ contract, host, mount, testCase })
        ).toBeUndefined();
      }
    );
  });
}
