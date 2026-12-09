export type CoachingHarnessResult =
  | { ok: true; output: string }
  | {
      ok: false;
      reason: "timeout" | "spawn_failed" | "nonzero_exit";
      message: string;
    };

export type CoachingPackInfo = {
  name: string;
  displayName: string;
  version: string | null;
  description: string | null;
  signals: string[];
};
