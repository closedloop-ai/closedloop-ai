import assert from "node:assert/strict";
import {
  AgentComponentKind,
  PLUGIN_CHILD_KINDS,
} from "@repo/api/src/types/agent-component";
import { test } from "vitest";
import { PLUGIN_CHILD_KINDS_SQL_LIST } from "../src/main/database/db-helpers.js";

test("renders every plugin child kind as a quoted SQL literal, in the constant's order", () => {
  assert.equal(
    PLUGIN_CHILD_KINDS_SQL_LIST,
    [
      AgentComponentKind.Skill,
      AgentComponentKind.Command,
      AgentComponentKind.Subagent,
      AgentComponentKind.Mcp,
    ]
      .map((kind) => `'${kind}'`)
      .join(", ")
  );
});

test("quotes every member so the rendered list cannot break out of the IN clause", () => {
  const quoted = PLUGIN_CHILD_KINDS_SQL_LIST.split(", ");
  assert.equal(quoted.length, PLUGIN_CHILD_KINDS.length);
  for (const [index, member] of quoted.entries()) {
    assert.equal(member, `'${PLUGIN_CHILD_KINDS[index]}'`);
  }
});
