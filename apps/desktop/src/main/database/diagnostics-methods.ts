import type {
  DiagnosticsData,
  DiagnosticsRequest,
} from "../../shared/diagnostics-contract.js";
import type { OpencodeWithheldSubagentReport } from "../collectors/opencode/opencode-withheld-subagents.js";
import { getDiagnosticsData } from "./diagnostics-store.js";
import {
  listOpencodeWithheldScans,
  recordOpencodeWithheldSubagents,
} from "./opencode-withheld-store.js";
import type { DesktopPrisma } from "./prisma-client.js";

export type DiagnosticsMethods = {
  diagnostics: {
    getData(request?: DiagnosticsRequest): Promise<DiagnosticsData>;
    recordOpencodeWithheld(
      report: OpencodeWithheldSubagentReport,
      observedAt: string
    ): Promise<void>;
    listOpencodeWithheldScanPaths(): Promise<string[]>;
  };
};

export function createDiagnosticsMethods(
  prisma: DesktopPrisma,
  log: (message: string) => void
): DiagnosticsMethods {
  return {
    diagnostics: {
      getData: (request) => getDiagnosticsData(prisma, request, log),
      recordOpencodeWithheld: (report, observedAt) =>
        recordOpencodeWithheldSubagents(prisma, report, observedAt),
      listOpencodeWithheldScanPaths: async () => {
        const scans = await listOpencodeWithheldScans(prisma);
        return scans.map((scan) => scan.sourcePath);
      },
    },
  };
}
