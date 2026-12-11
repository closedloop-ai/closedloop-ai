import assert from "node:assert/strict";
import { test } from "vitest";
import {
  emitPackIdentity,
  pluginPackCandidates,
} from "../src/main/dashboard/agent-component-pack-identity.js";

test("a plugin emits the SAME candidate set its usage rollup summed over", () => {
  const merged = {
    packIds: new Set(["p2", "p1"]),
    representative: { component_key: "rtk" },
  };

  assert.deepEqual(emitPackIdentity(merged, true), {
    packIds: ["p1", "p2", "rtk"],
  });
  assert.deepEqual(
    emitPackIdentity(merged, true).packIds,
    [...pluginPackCandidates(merged)].sort()
  );
});

test("a child row emits the pack it belongs to, not its own key", () => {
  assert.deepEqual(
    emitPackIdentity(
      {
        packIds: new Set(["rtk"]),
        representative: { component_key: "code-review" },
      },
      false
    ),
    { packIds: ["rtk"] }
  );
});

test("a component in no pack OMITS the field rather than emitting an empty list", () => {
  assert.deepEqual(
    emitPackIdentity(
      {
        packIds: new Set<string>(),
        representative: { component_key: "orchestrator" },
      },
      false
    ),
    {}
  );
});

test("a key-less plugin with no folded packs OMITS the field", () => {
  assert.deepEqual(
    emitPackIdentity(
      { packIds: new Set<string>(), representative: { component_key: null } },
      true
    ),
    {}
  );
});
