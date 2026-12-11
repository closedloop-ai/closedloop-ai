import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { ImportPauseGate } from "../src/main/collectors/engine/collector-manager-import-pause";

describe("ImportPauseGate parked acknowledgement", () => {
  it("is not parked merely because a pause was requested", () => {
    const gate = new ImportPauseGate();
    gate.pause();

    assert.equal(gate.isPaused(), true);
    assert.equal(gate.isParked(), false);
  });

  it("reports parked once the loop actually waits, and clears on resume", async () => {
    const gate = new ImportPauseGate();
    gate.pause();

    const waited = gate.wait();
    assert.equal(gate.isParked(), true);

    gate.resume();
    await waited;

    assert.equal(gate.isPaused(), false);
    assert.equal(gate.isParked(), false);
  });

  it("stays unparked when the gate is open, since wait() never blocks", async () => {
    const gate = new ImportPauseGate();

    await gate.wait();

    assert.equal(gate.isParked(), false);
  });

  it("tracks every waiter, so one harness resuming does not unpark the rest", async () => {
    const gate = new ImportPauseGate();
    gate.pause();

    const first = gate.wait();
    const second = gate.wait();
    assert.equal(gate.isParked(), true);

    gate.resume();
    await first;
    await second;

    assert.equal(gate.isParked(), false);
  });
});
