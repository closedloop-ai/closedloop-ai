export type OpencodeWithheldReconciliationOptions = {
  hasRecordedOpencodeWithheldScan?: (dbPath: string) => boolean;
};

export type OpencodeWithheldReconciliationInput = {
  listRecordedScanPaths: () => Promise<string[]>;
  log: (message: string) => void;
};

export async function resolveOpencodeWithheldReconciliation(
  input: OpencodeWithheldReconciliationInput
): Promise<OpencodeWithheldReconciliationOptions> {
  try {
    const recordedScanPaths = await input.listRecordedScanPaths();
    return {
      hasRecordedOpencodeWithheldScan: (dbPath: string) =>
        recordedScanPaths.includes(dbPath),
    };
  } catch (error) {
    input.log(
      `opencode withheld-scan lookup failed: ${error instanceof Error ? error.message : String(error)}`
    );
    return {};
  }
}
