export function reportFirstFailure(
  writes: readonly Promise<unknown>[],
  onFailure: (error: unknown) => void
): void {
  Promise.allSettled(writes).then((results) => {
    const failed = results.find(
      (result): result is PromiseRejectedResult => result.status === "rejected"
    );
    if (failed) {
      onFailure(failed.reason);
    }
  });
}
