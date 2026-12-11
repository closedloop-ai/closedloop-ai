import { expect, test } from "@playwright/test";
import { documentStates, runFixture } from "./launch";
import { allFailures } from "./oracle";
import { row } from "./rows";
import { isMainWitness, isRendererWitness, isStart } from "./witness";

test(
  "W16 calls after the take are the final tail",
  row("W16:final-tail"),
  async () => {
    const result = await runFixture({ scenario: "tail" });
    expect(allFailures(result.verdict)).toEqual([]);
    expect(documentStates(result)).toEqual(["main:0 written"]);
    expect(result.record.status.processes?.main?.state).toBe("written");
    const timings = result.record.status.timings;
    expect(timings?.rendererTakeToExitMs).toBeGreaterThan(0);
    expect(timings?.mainTakeToExitMs).toBeGreaterThan(0);
    const timeOrigin = result.witnesses.find(isStart)?.timeOrigin ?? Number.NaN;
    const resultAt =
      timeOrigin + (timings?.takes[0]?.resultMs ?? Number.POSITIVE_INFINITY);
    const renderer = result.witnesses
      .filter(isRendererWitness)
      .filter((e) => e.t > resultAt);
    const main = result.witnesses
      .filter(isMainWitness)
      .filter((e) => e.t > resultAt);
    expect(
      renderer.filter((e) => e.name === "tailTick").length,
      "renderer timer calls after the take result"
    ).toBeGreaterThan(0);
    expect(
      main.filter((e) => e.name === "onTailIpc").length,
      "main IPC calls (persisted state) after the take result"
    ).toBeGreaterThan(0);
    expect(
      main.filter((e) => e.name === "quitTail").length,
      "main quit handler call"
    ).toBe(1);
  }
);
