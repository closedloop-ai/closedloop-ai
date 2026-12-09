import path from "node:path";
import { TRANSCRIPT_MAIN_FILE_KEY } from "./transcript-sync-types.js";

export type TranscriptLiveActivity = {
  harness: string;
  externalSessionId: string;
  sourcePath: string;
  changedPaths?: readonly string[];
};

export type LiveActivityArm = {
  debounceKeySuffix: string;
  candidatePath: string;
  childOfSourcePath: string | null;
};

export function planLiveActivityArms(
  activity: TranscriptLiveActivity
): LiveActivityArm[] {
  const changedPaths = activity.changedPaths ?? [];
  if (changedPaths.length === 0) {
    return [
      {
        debounceKeySuffix: TRANSCRIPT_MAIN_FILE_KEY,
        candidatePath: activity.sourcePath,
        childOfSourcePath: null,
      },
    ];
  }
  const mappedSource = path.resolve(activity.sourcePath);
  const arms: LiveActivityArm[] = [];
  const seen = new Set<string>();
  for (const changedPath of changedPaths) {
    const isChild = path.resolve(changedPath) !== mappedSource;
    const debounceKeySuffix = isChild
      ? path.resolve(changedPath)
      : TRANSCRIPT_MAIN_FILE_KEY;
    if (seen.has(debounceKeySuffix)) {
      continue;
    }
    seen.add(debounceKeySuffix);
    arms.push({
      debounceKeySuffix,
      candidatePath: isChild ? changedPath : activity.sourcePath,
      childOfSourcePath: isChild ? activity.sourcePath : null,
    });
  }
  return arms;
}
