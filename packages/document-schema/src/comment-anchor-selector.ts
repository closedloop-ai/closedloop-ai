import {
  CommentAnchorPlacementState,
  type CommentAnchorPosition,
  type CommentAnchorQuote,
} from "@repo/realtime-contract/doc-sync-internal";
import type { FlatText } from "./comment-anchor-flatten";

export type TextSelector = {
  quote: CommentAnchorQuote;
  position?: CommentAnchorPosition;
};

export type ResolvedTextSelector = {
  start: number;
  end: number;
  state:
    | typeof CommentAnchorPlacementState.Anchored
    | typeof CommentAnchorPlacementState.Moved;
};

export function resolveTextSelector(
  flat: Pick<FlatText, "text">,
  selector: TextSelector
): ResolvedTextSelector | null {
  const { text } = flat;
  const { exact } = selector.quote;
  if (exact.length === 0) {
    return null;
  }
  let best: ScoredCandidate | null = null;
  for (
    let start = text.indexOf(exact);
    start !== -1;
    start = text.indexOf(exact, start + 1)
  ) {
    const candidate = scoreCandidate(text, start, selector);
    if (best === null || candidate.score > best.score) {
      best = candidate;
    }
  }
  if (best === null) {
    return null;
  }
  return {
    start: best.start,
    end: best.end,
    state: best.isExact
      ? CommentAnchorPlacementState.Anchored
      : CommentAnchorPlacementState.Moved,
  };
}

type ScoredCandidate = {
  start: number;
  end: number;
  score: number;
  isExact: boolean;
};

function scoreCandidate(
  text: string,
  start: number,
  { quote, position }: TextSelector
): ScoredCandidate {
  const end = start + quote.exact.length;
  const prefixMatch = matchBackward(text, start, quote.prefix);
  const suffixMatch = matchForward(text, end, quote.suffix);
  const distance =
    position === undefined ? 0 : Math.abs(start - position.start);
  return {
    start,
    end,
    score: prefixMatch + suffixMatch - distance / 1000,
    isExact:
      prefixMatch === quote.prefix.length &&
      suffixMatch === quote.suffix.length &&
      position !== undefined &&
      position.start === start &&
      position.end === end,
  };
}

function matchBackward(text: string, start: number, prefix: string): number {
  let matched = 0;
  while (
    matched < prefix.length &&
    matched < start &&
    prefix.at(-1 - matched) === text[start - 1 - matched]
  ) {
    matched++;
  }
  return matched;
}

function matchForward(text: string, end: number, suffix: string): number {
  let matched = 0;
  while (
    matched < suffix.length &&
    end + matched < text.length &&
    suffix[matched] === text[end + matched]
  ) {
    matched++;
  }
  return matched;
}

export const COMMENT_ANCHOR_CONTEXT_LENGTH = 32;

export function textSelectorAt(
  text: string,
  { start, end }: CommentAnchorPosition
): Required<TextSelector> {
  return {
    quote: {
      exact: text.slice(start, end),
      prefix: text.slice(
        Math.max(0, start - COMMENT_ANCHOR_CONTEXT_LENGTH),
        start
      ),
      suffix: text.slice(end, end + COMMENT_ANCHOR_CONTEXT_LENGTH),
    },
    position: { start, end },
  };
}
