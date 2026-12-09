export const DirectoryWalkSkipReason = {
  ReadError: "read-error",
  MaxDepth: "max-depth",
} as const;
export type DirectoryWalkSkipReason =
  (typeof DirectoryWalkSkipReason)[keyof typeof DirectoryWalkSkipReason];

export type DirectoryWalkSkipSink = (
  dir: string,
  reason: DirectoryWalkSkipReason
) => void;

export type DirectoryWalkSkipOptions = {
  onSkip?: DirectoryWalkSkipSink;
};

export function reportReaddirSkip(
  dir: string,
  error: unknown,
  onSkip?: DirectoryWalkSkipSink
): void {
  if ((error as NodeJS.ErrnoException | undefined)?.code === "ENOENT") {
    return;
  }
  onSkip?.(dir, DirectoryWalkSkipReason.ReadError);
}
