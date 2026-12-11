import type {
  TokenTrendPoint,
  TokenTrendResponse,
} from "@repo/api/src/types/agent-component-analytics";

export type TokenTrendPageRequest = {
  cursor?: string;
  since?: string;
  until?: string;
};

export const FIRST_TOKEN_TREND_PAGE: TokenTrendPageRequest = {};

export type TokenTrendRepeatedCursor = { repeatedCursor: string };

export type TokenTrendPageParam =
  | TokenTrendPageRequest
  | TokenTrendRepeatedCursor;

export class TokenTrendCursorLoopError extends Error {
  constructor() {
    super("the server sent inconsistent results, so loading stopped");
    this.name = "TokenTrendCursorLoopError";
  }
}

export function isRepeatedCursor(
  param: TokenTrendPageParam
): param is TokenTrendRepeatedCursor {
  return "repeatedCursor" in param;
}

export function nextTokenTrendPageParam(
  lastPage: TokenTrendResponse,
  firstPage: TokenTrendResponse,
  priorParams: readonly TokenTrendPageParam[]
): TokenTrendPageParam | undefined {
  const cursor = lastPage.nextCursor;
  if (!cursor) {
    return undefined;
  }
  const appliedWindow = firstPage.appliedWindow;
  if (!appliedWindow) {
    return undefined;
  }
  const alreadyRead = priorParams.some(
    (param) => !isRepeatedCursor(param) && param.cursor === cursor
  );
  if (alreadyRead) {
    return { repeatedCursor: cursor };
  }
  return {
    cursor,
    since: appliedWindow.since,
    ...(appliedWindow.until ? { until: appliedWindow.until } : {}),
  };
}

export function mergeTokenTrendPages(
  pages: readonly TokenTrendResponse[]
): TokenTrendResponse {
  const [first] = pages;
  if (!first) {
    throw new Error("no token-trend page to merge");
  }
  const last = pages.at(-1) ?? first;
  const stoppedShort = Boolean(last.nextCursor);
  return {
    slug: first.slug,
    points: pages.flatMap((page) => page.points).sort(byStartThenSession),
    models: [...new Set(pages.flatMap((page) => page.models))].sort(),
    ...(first.appliedWindow ? { appliedWindow: first.appliedWindow } : {}),
    ...(last.truncated || stoppedShort ? { truncated: true } : {}),
  };
}

function byStartThenSession(a: TokenTrendPoint, b: TokenTrendPoint): number {
  const byStart =
    Date.parse(a.sessionStartedAt) - Date.parse(b.sessionStartedAt);
  if (byStart !== 0 && !Number.isNaN(byStart)) {
    return byStart;
  }
  if (a.sessionId < b.sessionId) {
    return -1;
  }
  if (a.sessionId > b.sessionId) {
    return 1;
  }
  return 0;
}
