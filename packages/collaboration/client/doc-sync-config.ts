"use client";

import { createContext, type ReactNode } from "react";

export type DocSyncMentionCandidate = {
  id: string;
  firstName: string | null;
  lastName: string | null;
  email: string;
  avatarUrl?: string | null;
  active: boolean;
};

export type DocSyncResolvedUser = { name: string; avatarUrl?: string };

export type DocSyncConfig = {
  fetchToken: (room: string) => Promise<unknown>;
  self: { id: string; color: string } | null;
  resolveUser: (id: string) => DocSyncResolvedUser | undefined;
  mentionCandidates: readonly DocSyncMentionCandidate[];
  maxMentionSuggestions: number;
  renderMentionSuggestions: (
    props: DocSyncMentionSuggestionsProps
  ) => ReactNode;
};

export type DocSyncMentionSuggestionsProps = {
  suggestions: readonly DocSyncMentionCandidate[];
  activeIndex: number;
  onActiveIndexChange: (index: number) => void;
  anchorRect: DOMRect;
  onSelect: (candidate: DocSyncMentionCandidate) => void;
  container: HTMLElement;
};

export const DocSyncConfigContext = createContext<DocSyncConfig | null>(null);
