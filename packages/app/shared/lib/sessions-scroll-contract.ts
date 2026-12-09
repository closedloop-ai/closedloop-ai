export const SESSIONS_SCROLL_RESTORE_MAX_ATTEMPTS = 30;

export type SessionsScrollKey = string;

export function computeMaxScrollTop(
  scrollHeight: number,
  clientHeight: number
): number {
  return Math.max(0, scrollHeight - clientHeight);
}

export function clampScrollRestoreTarget(
  desiredScrollTop: number,
  maxScrollTop: number
): number {
  return maxScrollTop > 0
    ? Math.min(desiredScrollTop, maxScrollTop)
    : desiredScrollTop;
}

export function hasStoredScrollPosition(
  value: number | null | undefined
): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export type SessionsScrollContractAdapter = {
  hostLabel: string;
  maxRestoreAttempts: number;
  computeMaxScrollTop: (scrollHeight: number, clientHeight: number) => number;
  clampScrollRestoreTarget: (
    desiredScrollTop: number,
    maxScrollTop: number
  ) => number;
  hasStoredScrollPosition: (value: number | null | undefined) => boolean;
};

export function runSessionsScrollContractConformance(
  adapter: SessionsScrollContractAdapter
): void {
  assertContractEqual(
    adapter.maxRestoreAttempts,
    SESSIONS_SCROLL_RESTORE_MAX_ATTEMPTS,
    `${adapter.hostLabel}: retry bound must match the shared contract`
  );

  assertContractEqual(
    adapter.hasStoredScrollPosition(undefined),
    false,
    `${adapter.hostLabel}: must never attempt a restore when nothing is remembered`
  );
  assertContractEqual(
    adapter.hasStoredScrollPosition(null),
    false,
    `${adapter.hostLabel}: must never attempt a restore when nothing is remembered`
  );
  assertContractEqual(
    adapter.hasStoredScrollPosition(120),
    true,
    `${adapter.hostLabel}: must attempt a restore when a position is remembered`
  );

  const clampCases: ReadonlyArray<{
    desiredScrollTop: number;
    scrollHeight: number;
    clientHeight: number;
    expected: number;
  }> = [
    {
      desiredScrollTop: 400,
      scrollHeight: 1000,
      clientHeight: 600,
      expected: 400,
    },
    {
      desiredScrollTop: 900,
      scrollHeight: 1000,
      clientHeight: 600,
      expected: 400,
    },
    {
      desiredScrollTop: 50,
      scrollHeight: 300,
      clientHeight: 600,
      expected: 50,
    },
    { desiredScrollTop: 0, scrollHeight: 1000, clientHeight: 600, expected: 0 },
  ];
  for (const testCase of clampCases) {
    const maxScrollTop = adapter.computeMaxScrollTop(
      testCase.scrollHeight,
      testCase.clientHeight
    );
    const result = adapter.clampScrollRestoreTarget(
      testCase.desiredScrollTop,
      maxScrollTop
    );
    assertContractEqual(
      result,
      testCase.expected,
      `${adapter.hostLabel}: clamp mismatch for desired=${testCase.desiredScrollTop} scrollHeight=${testCase.scrollHeight} clientHeight=${testCase.clientHeight}`
    );
  }
}

function assertContractEqual(
  actual: unknown,
  expected: unknown,
  message: string
): void {
  if (!Object.is(actual, expected)) {
    throw new Error(
      `${message} (expected ${String(expected)}, got ${String(actual)})`
    );
  }
}
