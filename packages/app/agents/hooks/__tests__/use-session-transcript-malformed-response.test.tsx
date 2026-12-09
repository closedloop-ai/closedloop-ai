import type { TranscriptAccessResponse } from "@repo/api/src/types/desktop-transcripts";
import { useQueryClient } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppCoreStoryProviders } from "../../../shared/storybook/decorators";
import { MAIN_TRANSCRIPT_FILE_KEY } from "../../lib/session-transcript-href";
import { agentSessionKeys } from "../agent-session-keys";
import { useTranscriptAccess } from "../use-session-transcript";

const SESSION_ID = "session-1";

describe("useTranscriptAccess malformed access response", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  async function advance(ms: number) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  }

  async function settle() {
    for (let i = 0; i < 8; i += 1) {
      await advance(1);
    }
  }

  it("does not throw when the access response omits files", async () => {
    const filesOmitted = { sessionId: SESSION_ID } as TranscriptAccessResponse;
    let client: ReturnType<typeof useQueryClient> | undefined;
    function ClientProbe() {
      client = useQueryClient();
      return null;
    }
    const wrapper = ({ children }: { children: ReactNode }) => (
      <AppCoreStoryProviders
        apiRoutes={[
          {
            method: "GET",
            path: `/agent-sessions/${SESSION_ID}/transcript`,
            respond: () => filesOmitted,
          },
        ]}
      >
        <ClientProbe />
        {children}
      </AppCoreStoryProviders>
    );
    const { result } = renderHook(() => useTranscriptAccess(SESSION_ID), {
      wrapper,
    });
    await settle();

    expect(result.current.data).toEqual(filesOmitted);
    expect(result.current.isError).toBe(false);

    const query = client?.getQueryCache().find({
      queryKey: agentSessionKeys.transcriptAccess(
        SESSION_ID,
        MAIN_TRANSCRIPT_FILE_KEY
      ),
    });
    if (query === undefined) {
      throw new Error("the transcript-access query was never observed");
    }
    const resolveInterval = query.observers[0]?.options.refetchInterval;
    if (typeof resolveInterval !== "function") {
      throw new Error("refetchInterval is not the pending-poll resolver");
    }
    expect(resolveInterval(query)).toBe(false);
  });
});
