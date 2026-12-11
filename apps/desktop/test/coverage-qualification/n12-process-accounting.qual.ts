import { expect, test } from "@playwright/test";
import type { FaultKnobs } from "../e2e/helpers/desktop-e2e-coverage-qualification";
import type { MainSummary } from "../e2e/helpers/desktop-e2e-coverage-reduce";
import {
  documentStates,
  type FixtureResult,
  runFixture,
  writeConsumerFixture,
} from "./launch";
import { allFailures } from "./oracle";
import { row, type VariantId } from "./rows";

const CENSUS_KIND = /^(worker|utility|nested|unknown)$/;

function mainOf(result: FixtureResult): MainSummary {
  const main = result.record.status.processes?.main;
  if (!main) {
    throw new Error("status.processes.main is absent");
  }
  return main;
}

test(
  "N12 launch 1: every process kind ends, main is summed exactly",
  row("N12:processes"),
  async () => {
    const result = await runFixture({ scenario: "processes" });
    expect(allFailures(result.verdict)).toEqual([]);
    expect(documentStates(result)).toEqual(["main:0 written"]);
    const main = mainOf(result);
    expect(main.state).toBe("written");
    expect(main.files).toBe(2);
    expect(main.takeFile).not.toBeNull();
    const others = result.record.processes.filter(
      (p) => !(p.pid === main.pid && p.threadId === 0)
    );
    for (const proc of others) {
      expect(Number.isInteger(proc.pid), proc.file).toBe(true);
      expect(Number.isInteger(proc.threadId), proc.file).toBe(true);
      expect(proc.kind, proc.file).toMatch(CENSUS_KIND);
    }
    expect(others.length).toBeGreaterThan(0);
    expect(
      result.record.dropped.processes,
      "the CLI's file holds no app script"
    ).toBeGreaterThan(0);
    writeConsumerFixture("n12-1-processes", result, {
      expect:
        "processes.main written; no loss from any other process; their code served as triggers",
      kinds: others.map((p) => `${p.file} ${p.kind}`),
    });
  }
);

const KNOBBED: {
  name: string;
  variant: VariantId;
  knobs: FaultKnobs;
  check: (r: FixtureResult) => void;
  consumer: string;
}[] = [
  {
    name: "2: the take file deleted",
    variant: "N12:take-file-deleted",
    knobs: { deleteMainTakeFile: true },
    check: (r) => {
      expect(r.record.status.main).toBe("taken");
      expect(mainOf(r).state).toBe("missing");
      expect(mainOf(r).files).toBe(1);
    },
    consumer: "processes_missing; the spec always",
  },
  {
    name: "3: every main file deleted",
    variant: "N12:main-files-deleted",
    knobs: { deleteAllMainFiles: true },
    check: (r) => {
      expect(mainOf(r).state).toBe("missing");
      expect(mainOf(r).files).toBe(0);
    },
    consumer: "processes_missing",
  },
  {
    name: "4: the take file truncated",
    variant: "N12:take-file-truncated",
    knobs: { truncateMainTakeFile: true },
    check: (r) => {
      const main = mainOf(r);
      expect(main.state).toBe("missing");
      expect(r.record.dropped.unreadable).toContain(`main/${main.takeFile}`);
    },
    consumer: "unreadable and processes_missing",
  },
  {
    name: "5: the flush never runs",
    variant: "N12:no-flush",
    knobs: { skipFlush: true },
    check: (r) => {
      const main = mainOf(r);
      expect(main.takeFile).toBeNull();
      expect(main.state).toBe("written");
      expect(r.record.status.main).not.toBe("taken");
      expect(documentStates(r)).toEqual(["main:0 flush_not_run"]);
    },
    consumer:
      "takeFile null, main written from the exit file, every document flush_not_run, main_not_taken",
  },
];

for (const variant of KNOBBED) {
  test(`N12 launch ${variant.name}`, row(variant.variant), async () => {
    const result = await runFixture({
      scenario: "basic",
      knobs: variant.knobs,
    });
    expect(allFailures(result.verdict)).toEqual([]);
    variant.check(result);
    writeConsumerFixture(`n12-${variant.name.split(":")[0]}`, result, {
      expect: variant.consumer,
      knobs: variant.knobs,
    });
  });
}
