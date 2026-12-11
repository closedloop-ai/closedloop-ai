import type {
  DiagnosticsWithheldRow,
  DiagnosticsWithheldScan,
} from "../../shared/diagnostics-contract.js";
import type {
  OpencodeWithheldSubagentReport,
  OpencodeWithheldSubagentRoot,
} from "../collectors/opencode/opencode-withheld-subagents.js";
import type { DesktopPrisma } from "./prisma-client.js";

export async function recordOpencodeWithheldSubagents(
  prisma: DesktopPrisma,
  report: OpencodeWithheldSubagentReport,
  observedAt: string
): Promise<void> {
  const keptRootIds = report.roots.map((root) => root.rootRawId);
  await prisma.write((client) =>
    client.$transaction(async (tx) => {
      await tx.opencodeWithheldSubagentRoot.deleteMany({
        where:
          keptRootIds.length === 0
            ? { sourcePath: report.sourcePath }
            : {
                sourcePath: report.sourcePath,
                rootRawId: { notIn: keptRootIds },
              },
      });
      for (const root of report.roots) {
        const row = toWriteRow(root, report.sourcePath, observedAt);
        await tx.opencodeWithheldSubagentRoot.upsert({
          where: {
            sourcePath_rootRawId: {
              sourcePath: report.sourcePath,
              rootRawId: root.rootRawId,
            },
          },
          create: row,
          update: row,
          select: { sourcePath: true, rootRawId: true },
        });
      }
      await tx.opencodeWithheldScan.upsert({
        where: { sourcePath: report.sourcePath },
        create: { sourcePath: report.sourcePath, observedAt },
        update: { observedAt },
        select: { sourcePath: true },
      });
    })
  );
}

export async function listOpencodeWithheldSubagents(
  prisma: DesktopPrisma
): Promise<DiagnosticsWithheldRow[]> {
  const rows = await prisma.read((reader) =>
    reader.opencodeWithheldSubagentRoot.findMany({
      orderBy: [{ observedAt: "desc" }, { rootRawId: "asc" }],
    })
  );
  return rows.map((row) => ({
    rootRawId: row.rootRawId,
    sourcePath: row.sourcePath,
    withheldCount: row.withheldCount,
    reason: row.reason,
    withheldTokens: row.withheldTokens,
    withheldCacheTokens: row.withheldCacheTokens,
    earliestChildStartedAt: row.earliestChildStartedAt,
    latestChildEndedAt: row.latestChildEndedAt,
    windowPartial: row.windowPartial,
    observedAt: row.observedAt,
  }));
}

export async function listOpencodeWithheldScans(
  prisma: DesktopPrisma
): Promise<DiagnosticsWithheldScan[]> {
  const rows = await prisma.read((reader) =>
    reader.opencodeWithheldScan.findMany({
      orderBy: [{ observedAt: "desc" }, { sourcePath: "asc" }],
    })
  );
  return rows.map((row) => ({
    sourcePath: row.sourcePath,
    observedAt: row.observedAt,
  }));
}

function toWriteRow(
  root: OpencodeWithheldSubagentRoot,
  sourcePath: string,
  observedAt: string
): {
  rootRawId: string;
  sourcePath: string;
  withheldCount: number;
  reason: string;
  withheldTokens: number | null;
  withheldCacheTokens: number | null;
  earliestChildStartedAt: string | null;
  latestChildEndedAt: string | null;
  windowPartial: boolean;
  observedAt: string;
} {
  return {
    rootRawId: root.rootRawId,
    sourcePath,
    withheldCount: root.withheldCount,
    reason: root.reason,
    withheldTokens: root.withheldTokens,
    withheldCacheTokens: root.withheldCacheTokens,
    earliestChildStartedAt: root.earliestChildStartedAt,
    latestChildEndedAt: root.latestChildEndedAt,
    windowPartial: root.windowPartial,
    observedAt,
  };
}
