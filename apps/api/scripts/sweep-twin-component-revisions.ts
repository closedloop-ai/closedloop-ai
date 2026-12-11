import { fileURLToPath } from "node:url";
import { z } from "zod";
import {
  sweepTwinComponentRevisions,
  type TwinRevisionSweepResult,
} from "../app/agent-components/twin-revision-sweep/service";
import { type ScriptOutput, scriptOutput } from "./script-progress-output";

export async function runTwinRevisionSweep(params: {
  apply: boolean;
  organizationId?: string;
  output: ScriptOutput;
}): Promise<TwinRevisionSweepResult> {
  const result = await sweepTwinComponentRevisions({
    apply: params.apply,
    ...(params.organizationId ? { organizationId: params.organizationId } : {}),
  });
  await params.output.log(
    `scanned ${result.scanned}, twins ${result.twins}, ${
      params.apply ? "deleted" : "would delete"
    } ${result.deleted}, kept-referenced ${result.keptReferenced}, kept-busy ${result.keptBusy}, kept-unverifiable ${result.keptUnverifiable}`
  );
  return result;
}

async function main(): Promise<void> {
  const apply = process.env.APPLY === "1";
  const organizationId = parseOrganizationId(process.env.ORG_ID);
  await scriptOutput.log(
    `Twin revision sweep — scope: ${organizationId ?? "all organizations"}`
  );
  if (!apply) {
    await scriptOutput.log(
      "PREVIEW MODE — nothing will be deleted. Re-run with APPLY=1 to apply."
    );
  }
  await runTwinRevisionSweep({
    apply,
    ...(organizationId === null ? {} : { organizationId }),
    output: scriptOutput,
  });
}

export function parseOrganizationId(value: string | undefined): string | null {
  if (value === undefined) {
    return null;
  }
  const parsed = z.uuid().safeParse(value.trim());
  if (!parsed.success) {
    throw new Error(`ORG_ID must be a UUID; got ${JSON.stringify(value)}`);
  }
  return parsed.data;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    scriptOutput.error(error);
    process.exitCode = 1;
  });
}
