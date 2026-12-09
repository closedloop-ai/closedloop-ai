import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createScriptOutput,
  type ScriptWritable,
} from "../script-progress-output";

const sweepTwinComponentRevisions = vi.hoisted(() => vi.fn());

vi.mock("@/app/agent-components/twin-revision-sweep/service", () => ({
  sweepTwinComponentRevisions,
}));

import {
  parseOrganizationId,
  runTwinRevisionSweep,
} from "../sweep-twin-component-revisions";

const TRAILING_NEWLINE = /\n$/;
const ORG_ID = "00000000-0000-7000-8000-000000000001";
const RESULT = {
  scanned: 9,
  twins: 4,
  deleted: 2,
  keptReferenced: 2,
  keptBusy: 1,
  keptUnverifiable: 3,
};

function captureStream(lines: string[]): ScriptWritable {
  return {
    write(chunk, callback) {
      lines.push(chunk.replace(TRAILING_NEWLINE, ""));
      callback(null);
      return true;
    },
  };
}

let stdout: string[];
let output: ReturnType<typeof createScriptOutput>;

beforeEach(() => {
  stdout = [];
  output = createScriptOutput({
    stdout: captureStream(stdout),
    stderr: captureStream([]),
  });
  sweepTwinComponentRevisions.mockResolvedValue(RESULT);
});

describe("runTwinRevisionSweep (ISS-14345)", () => {
  it("previews by default and reports what it would delete", async () => {
    await runTwinRevisionSweep({ apply: false, output });

    expect(sweepTwinComponentRevisions).toHaveBeenCalledWith({ apply: false });
    expect(stdout).toEqual([
      "scanned 9, twins 4, would delete 2, kept-referenced 2, kept-busy 1, kept-unverifiable 3",
    ]);
  });

  it("applies to one organization and reports what it deleted", async () => {
    await runTwinRevisionSweep({ apply: true, organizationId: ORG_ID, output });

    expect(sweepTwinComponentRevisions).toHaveBeenCalledWith({
      apply: true,
      organizationId: ORG_ID,
    });
    expect(stdout).toEqual([
      "scanned 9, twins 4, deleted 2, kept-referenced 2, kept-busy 1, kept-unverifiable 3",
    ]);
  });

  it.each([
    ["blank", ""],
    ["padded blank", "  "],
    ["not a UUID", "acme"],
  ])("refuses a %s ORG_ID instead of widening to every org", (_, value) => {
    expect(() => parseOrganizationId(value)).toThrow("ORG_ID must be a UUID");
  });

  it("sweeps every org only when ORG_ID is unset", () => {
    expect(parseOrganizationId(undefined)).toBeNull();
    expect(parseOrganizationId(` ${ORG_ID} `)).toBe(ORG_ID);
  });
});
