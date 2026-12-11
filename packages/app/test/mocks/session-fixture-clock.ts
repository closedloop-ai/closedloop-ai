import { SESSION_FIXTURE_NOW_MS } from "@repo/app/agents/components/sessions/session-list-fixtures";
import { afterEach, beforeEach, vi } from "vitest";

export function pinSessionFixtureClock(): void {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(SESSION_FIXTURE_NOW_MS);
  });

  afterEach(() => {
    vi.useRealTimers();
  });
}
