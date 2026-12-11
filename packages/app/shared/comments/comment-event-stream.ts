"use client";

import {
  ChannelKind,
  formatChannelAddress,
} from "@repo/realtime-contract/channels";
import {
  type CommentThreadSignalData,
  SignalTypes,
} from "@repo/realtime-contract/signals";
import { useMemo } from "react";
import { useSignals } from "../realtime/use-signals";

export type CommentEventStreamOptions = {
  organizationId: string | null | undefined;
  artifactId: string | null | undefined;
  onThreadSignal: (data: CommentThreadSignalData) => void;
  onResync: () => void;
  dataLoadedAt: () => number | undefined;
  poll: () => Promise<void>;
};

export function useCommentEventStream({
  organizationId,
  artifactId,
  onThreadSignal,
  onResync,
  dataLoadedAt,
  poll,
}: CommentEventStreamOptions): void {
  const channel = useMemo(
    () => commentsChannel(organizationId, artifactId),
    [organizationId, artifactId]
  );
  useSignals(channel, {
    types: SignalTypes[ChannelKind.Comments],
    onSignal: (signal) => onThreadSignal(signal.data),
    onResync,
    dataLoadedAt,
    poll,
  });
}

export function commentsChannel(
  organizationId: string | null | undefined,
  artifactId: string | null | undefined
): string | null {
  if (!(organizationId && artifactId)) {
    return null;
  }
  try {
    return formatChannelAddress(ChannelKind.Comments, organizationId, [
      artifactId,
    ]);
  } catch {
    return null;
  }
}
