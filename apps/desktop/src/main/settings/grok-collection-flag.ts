import { GROK_SESSION_COLLECTION_FLAG_KEY } from "@repo/api/src/types/grok-session-collection-flag";
import {
  isDesktopMainFeatureFlagEnabled,
  subscribeToDesktopMainFeatureFlagAssignment,
} from "../auth/desktop-feature-flag-assignment.js";

export function isGrokSessionCollectionEnabled(): boolean {
  return isDesktopMainFeatureFlagEnabled(GROK_SESSION_COLLECTION_FLAG_KEY);
}

export function watchGrokSessionCollectionFlag(onFlip: () => void): () => void {
  let last = isGrokSessionCollectionEnabled();
  return subscribeToDesktopMainFeatureFlagAssignment(() => {
    const next = isGrokSessionCollectionEnabled();
    if (next === last) {
      return;
    }
    last = next;
    onFlip();
  });
}
