import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  type MeshFixture,
  meshFixture,
  parseJsonOutput,
} from "./mesh-fixture.js";

let fixture: MeshFixture;
beforeEach(() => {
  fixture = meshFixture();
});
afterEach(() => {
  fixture.cleanup();
});

describe("list passes a roster entry's keys through", () => {
  it("prints a label key an entry carries on the line after its Mesh ID, and no such line for an entry without one", async () => {
    const agents = [
      { agentId: "claude:a", label: "fleet-orchestrator", repository: "r" },
      { agentId: "claude:b", repository: "r" },
    ];
    fixture.respond(
      { ok: true, commandResult: { agents } },
      { ok: true, commandResult: { agents } }
    );

    const human = await fixture.run(["list"]);
    const json = await fixture.run(["list", "--json"]);

    expect(human.stdout).toBe(
      [
        "agents:",
        "  agentId: claude:a",
        "  label: fleet-orchestrator",
        "  repository: r",
        "",
        "  agentId: claude:b",
        "  repository: r",
        "complete: true",
        "",
      ].join("\n")
    );
    expect(parseJsonOutput(json.stdout)).toMatchObject({ result: { agents } });
  });
});
