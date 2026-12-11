import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { TelemetryHarnessName } from "@closedloop-ai/telemetry-contract/resource";
import ts from "typescript6";
import { test } from "vitest";
import { defaultCollectors } from "../src/main/collectors/engine/default-collectors.js";
import {
  forEachNode,
  parseTypeScriptFile,
  propertyInitializer,
} from "./helpers/ts-ast.js";

const TRANSCRIPT_SYNC_FACTORY_PATH = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "src",
  "main",
  "transcript-sync",
  "desktop-transcript-sync-factory.ts"
);

const MATERIALIZE_SINK = "noteMaterializeOutcome";
const HARNESS_CONST = "TelemetryHarnessName";

const HARNESS_VALUE_BY_MEMBER: Readonly<Record<string, string>> =
  TelemetryHarnessName;

test("ISS-8600: the materialize wiring names every batch-materialized collector", () => {
  const batchHarnesses = batchCollectorHarnesses();

  assert.ok(
    batchHarnesses.length > 0,
    "the real collector roster must still declare a batch: true collector"
  );

  const wiring = materializeWiringHarnesses();
  assert.equal(
    wiring.wired,
    true,
    `the transcript lane must wire ${MATERIALIZE_SINK}`
  );
  assert.deepEqual(
    wiring.unknownMembers,
    [],
    `${HARNESS_CONST} members the telemetry contract does not declare cannot reach a record's harness.name`
  );
  assert.deepEqual(
    wiring.harnesses,
    batchHarnesses,
    `${MATERIALIZE_SINK} in desktop-transcript-sync-factory.ts must name every batch: true collector's harness — a new batch collector brings its own materialize runner and has to label its own records`
  );
});

function batchCollectorHarnesses(): string[] {
  const roster = defaultCollectors(
    { stateDir: path.join(tmpdir(), "iss-8600-batch-harness-guard") },
    () => undefined
  );
  return roster
    .filter((collector) => collector.batch === true)
    .map((collector) => collector.key)
    .sort();
}

function materializeWiringHarnesses(): MaterializeWiringHarnesses {
  const source = parseTypeScriptFile(TRANSCRIPT_SYNC_FACTORY_PATH);
  const sink = propertyInitializer(source, MATERIALIZE_SINK);
  if (!sink) {
    return { wired: false, harnesses: [], unknownMembers: [] };
  }

  const harnesses = new Set<string>();
  const unknownMembers = new Set<string>();
  forEachNode(sink, (node) => {
    if (
      !(
        ts.isPropertyAccessExpression(node) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === HARNESS_CONST
      )
    ) {
      return;
    }
    const value = HARNESS_VALUE_BY_MEMBER[node.name.text];
    if (value) {
      harnesses.add(value);
      return;
    }
    unknownMembers.add(node.name.text);
  });
  return {
    wired: true,
    harnesses: [...harnesses].sort(),
    unknownMembers: [...unknownMembers].sort(),
  };
}

type MaterializeWiringHarnesses = {
  readonly wired: boolean;
  readonly harnesses: string[];
  readonly unknownMembers: string[];
};
