"use client";

import { useCallback, useState } from "react";
import type {
  CommentsPaneDraft,
  CommentsPaneDrafts,
} from "./comments-pane-model";

export function useCommentsPaneDrafts(identity: string) {
  const [state, setState] = useState<{
    drafts: CommentsPaneDrafts;
    identity: string;
    generation: number;
  }>({ drafts: {}, identity, generation: 0 });
  const changed = state.identity !== identity;
  if (changed) {
    setState({ drafts: {}, identity, generation: state.generation + 1 });
  }
  const generation = changed ? state.generation + 1 : state.generation;
  const onDraftChange = useCallback(
    (key: string, draft: CommentsPaneDraft | null) => {
      setState((current) => {
        if (current.generation !== generation) {
          return current;
        }
        const { [key]: _dropped, ...rest } = current.drafts;
        return {
          ...current,
          drafts: draft === null ? rest : { ...rest, [key]: draft },
        };
      });
    },
    [generation]
  );
  return {
    drafts: state.identity === identity ? state.drafts : {},
    onDraftChange,
  };
}
