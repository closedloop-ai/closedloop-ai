import { describe, expect, it } from "vitest";
import { Harness } from "./model.ts";
import { readLines } from "./reader.ts";
import { SegmentKind as Kind, segmentEventSchema } from "./segment-events.ts";
import { SegmentTape } from "./segment-tape.ts";

describe("segment evidence projection", () => {
  it("distinguishes an output directive from the supporting source", () => {
    const tape = new SegmentTape();
    tape.observe(
      "user",
      user("Read reference.md.\nWrite the results to delivery.md."),
      1
    );
    expect(tape.finish()).toContainEqual(
      expect.objectContaining({ kind: Kind.Delivery, targets: ["delivery.md"] })
    );
  });

  it("requires an unambiguous PR create result from the exact call", () => {
    const tape = new SegmentTape();
    tape.observe(
      "response_item",
      call("pr", "exec_command", { cmd: "gh pr create" }),
      2
    );
    tape.observe(
      "response_item",
      result("unrelated", "https://github.com/org/repo/pull/4"),
      3
    );
    tape.observe(
      "response_item",
      result("pr", "https://github.com/org/repo/pull/5"),
      4
    );
    expect(
      tape.finish().filter(({ kind }) => kind === Kind.PullCreate)
    ).toEqual([
      expect.objectContaining({ call: 2, line: 4, targets: ["org/repo#5"] }),
    ]);
  });

  it("rejects failures, conflicting repository selectors and embedded shell data", () => {
    for (const [command, output] of [
      [
        "gh pr create",
        "Process exited with code 1\nOutput:\nhttps://github.com/org/repo/pull/4",
      ],
      ["gh pr create -R org/one", "https://github.com/org/two/pull/4"],
      ["cat <<'TXT'\ngh pr create\nTXT", "https://github.com/org/repo/pull/4"],
      ["gh pr create && git remote -v", "https://github.com/org/repo/pull/4"],
    ] as const) {
      const tape = new SegmentTape();
      tape.observe(
        "response_item",
        call("pr", "exec_command", { cmd: command }),
        2
      );
      tape.observe("response_item", result("pr", output), 3);
      expect(tape.finish().some(({ kind }) => kind === Kind.PullCreate)).toBe(
        false
      );
    }
  });

  it("rejects a creation URL from a native failed result", () => {
    const tape = new SegmentTape();
    tape.observe(
      "response_item",
      call("pr", "exec_command", { cmd: "gh pr create" }),
      2
    );
    tape.observe(
      "response_item",
      {
        payload: {
          type: "function_call_output",
          call_id: "pr",
          is_error: true,
          output: "https://github.com/org/repo/pull/4",
        },
      },
      3
    );
    expect(tape.finish()).toEqual([]);
  });

  it("binds a launch to its native child and maintains call-time target", () => {
    const tape = new SegmentTape();
    tape.observe(
      "response_item",
      call("launch", "spawn_agent", { prompt: "Implement ISS-501" }),
      2
    );
    tape.observe("user", user("Work on ISS-502"), 3);
    const id = "01234567-89ab-cdef-0123-456789abcdef";
    tape.observe(
      "response_item",
      result("launch", JSON.stringify({ agent_id: id })),
      4
    );
    expect(tape.finish()).toContainEqual(
      expect.objectContaining({
        kind: Kind.Launch,
        detail: id,
        targets: ["ISS-501"],
      })
    );
  });

  it("uses an exact literal wrapper dispatch and its aligned emitted result", () => {
    const tape = new SegmentTape();
    const code =
      'const p = await tools.exec_command({cmd: "gh pr create"}); text(p.output);';
    tape.observe("response_item", customCall("wrapper", code), 2);
    tape.observe(
      "response_item",
      customResult("wrapper", [
        "Script completed",
        "https://github.com/org/repo/pull/5",
      ]),
      4
    );
    expect(tape.finish()).toContainEqual(
      expect.objectContaining({
        kind: Kind.PullCreate,
        call: 2,
        line: 4,
        targets: ["org/repo#5"],
      })
    );
  });

  it("binds a literal ticket report batch to one separate returned record per ticket", () => {
    const tape = new SegmentTape();
    const command =
      "for ticket in ISS-610/2 ISS-611/1; do jq -c '.state' /reports/$ticket/session.json; done";
    const code = `const r = await tools.exec_command({cmd: ${JSON.stringify(command)}}); text(r.output);`;
    tape.observe("response_item", customCall("batch", code), 2);
    tape.observe(
      "response_item",
      customResult(
        "batch",
        ["Script completed", '{"scope":"ISS-610/2"}\n{"scope":"ISS-611/1"}'],
        "input_text"
      ),
      4
    );
    expect(tape.finish()).toContainEqual(
      expect.objectContaining({
        kind: Kind.PaidRead,
        call: 2,
        line: 4,
        targets: ["ISS-610", "ISS-611"],
      })
    );
  });

  it("rejects ticket mentions in a batch when the receipt for another input is missing", () => {
    const tape = new SegmentTape();
    const command =
      "for ticket in ISS-610 ISS-611; do jq -c '.state' /reports/$ticket/session.json; done";
    const code = `const r = await tools.exec_command({cmd: ${JSON.stringify(command)}}); text(r.output);`;
    tape.observe("response_item", customCall("batch", code), 2);
    tape.observe(
      "response_item",
      customResult("batch", [
        "Script completed",
        '{"report":{"issue":"ISS-610","related":"ISS-611"}}',
      ]),
      4
    );
    expect(tape.finish().some(({ kind }) => kind === Kind.PaidRead)).toBe(
      false
    );
  });

  it.each([
    { returned: "Exact output.", path: "/project/output.md", proved: true },
    {
      returned: "Different output.",
      path: "/project/output.md",
      proved: false,
    },
    { returned: "Exact output.", path: "/other/output.md", proved: false },
  ])(
    "checks saved write path and exact contents ($proved)",
    ({ returned, path, proved }) => {
      const tape = new SegmentTape();
      tape.observe(
        "assistant",
        {
          message: {
            content: [
              {
                type: "tool_use",
                id: "write",
                name: "Write",
                input: {
                  file_path: "/project/output.md",
                  content: "Exact output.",
                },
              },
            ],
          },
        },
        2
      );
      tape.observe(
        "user",
        {
          message: {
            content: [
              {
                type: "tool_result",
                tool_use_id: "write",
                content: "File saved.",
              },
            ],
          },
          toolUseResult: {
            type: "create",
            filePath: path,
            content: returned,
            originalFile: null,
            structuredPatch: [],
          },
        },
        3
      );
      const write = tape.finish().find(({ kind }) => kind === Kind.SavedFile);
      expect(write?.proofPath).toBe(proved ? path : undefined);
    }
  );

  it("resolves a literal variable specifically to the ticket-owned status log", () => {
    const tape = new SegmentTape();
    tape.observe(
      "response_item",
      call("status", "exec_command", {
        cmd: 'D=/reports/ISS-610; grep "passed" "$D/status.log" | head -1',
      }),
      2
    );
    tape.observe("response_item", result("status", "passed"), 3);
    expect(tape.finish()).toContainEqual(
      expect.objectContaining({
        kind: Kind.PaidStatusRead,
        targets: ["ISS-610"],
      })
    );
  });

  it("does not treat the first identity in a longer status report as unique", () => {
    const tape = new SegmentTape();
    const single = "Verified ISS-610.";
    const mixed = `${single}${" Details.".repeat(120)} ISS-611 requires review.`;
    const answer = (text: string) => ({
      payload: {
        type: "message",
        role: "assistant",
        content: [{ type: "output_text", text }],
      },
    });
    tape.observe("response_item", answer(single), 2);
    tape.observe("response_item", answer(mixed), 3);
    expect(
      tape.finish().filter(({ kind }) => kind === Kind.PaidReport)
    ).toMatchObject([{ line: 2, targets: ["ISS-610"] }]);
  });

  it("rejects an opaque wrapper or ambiguous receipt alignment", () => {
    for (const [code, outputs] of [
      [
        'const p = await tools.exec_command({cmd: "gh pr create"}); unknownAction(); text(p.output);',
        ["https://github.com/org/repo/pull/5"],
      ],
      [
        'const p = await tools.exec_command({cmd: "gh pr create"}); text(p.output);',
        ["https://github.com/org/repo/pull/5", "other text"],
      ],
    ] as const) {
      const tape = new SegmentTape();
      tape.observe("response_item", customCall("wrapper", code), 2);
      tape.observe("response_item", customResult("wrapper", outputs), 4);
      expect(tape.finish()).toEqual([]);
    }
  });

  it("does not treat a recoverable JavaScript parse error as a dispatch", () => {
    const tape = new SegmentTape();
    const code =
      'const p = await tools.exec_command({cmd: "gh pr create"}); text(p.output';
    tape.observe("response_item", customCall("broken", code), 2);
    tape.observe(
      "response_item",
      customResult("broken", ["https://github.com/org/repo/pull/5"]),
      4
    );
    expect(tape.finish()).toEqual([]);
  });

  it("keeps the capture readable when a deeply nested wrapper overwhelms the parser", () => {
    const tape = new SegmentTape();
    const code =
      'const p = await tools.exec_command({cmd: "gh pr create"}); text(' +
      "(".repeat(10_000) +
      "p.output" +
      ")".repeat(10_001);
    tape.observe("response_item", customCall("deep", code), 2);
    tape.observe(
      "response_item",
      customResult("deep", ["https://github.com/org/repo/pull/5"]),
      4
    );
    expect(tape.finish()).toEqual([]);
  });

  it("uses the create owner's native receipt even when an opaque wrapper prints a sibling read", async () => {
    const tape = new SegmentTape();
    const code =
      'const previous = await tools.mcp__closedloop__get_document({slug:"PLN-800"}); const created = await tools.mcp__closedloop__create_document({title:"Example"}); unknownAction(created); text(JSON.stringify(previous));';
    const rows = [
      codexRow("response_item", customCall("wrapped", code)),
      codexItem("get-document", "get", document("PLN-800")),
      codexItem("create-document", "create", document("PLN-801")),
      codexRow(
        "response_item",
        customResult("wrapped", [JSON.stringify(document("PLN-800"))])
      ),
    ];
    await Array.fromAsync(
      readLines(
        rows.map((row) => JSON.stringify(row)),
        { harness: Harness.Codex, segmentTape: tape }
      )
    );
    expect(
      tape.finish().filter(({ kind }) => kind === Kind.DocumentCreate)
    ).toMatchObject([{ call: 3, line: 3, targets: ["PLN-801"] }]);
  });

  it("rejects a failed native create and a successful read in the same wrapper", async () => {
    const tape = new SegmentTape();
    const rows = [
      codexRow(
        "response_item",
        customCall(
          "wrapped",
          'const previous = await tools.mcp__closedloop__get_document({slug:"PLN-800"}); const created = await tools.mcp__closedloop__create_document({title:"Example"}); text(JSON.stringify(previous));'
        )
      ),
      codexItem("get-document", "get", document("PLN-800")),
      codexItem("create-document", "create", document("PLN-801"), true),
      codexRow(
        "response_item",
        customResult("wrapped", [JSON.stringify(document("PLN-800"))])
      ),
    ];
    await Array.fromAsync(
      readLines(
        rows.map((row) => JSON.stringify(row)),
        { harness: Harness.Codex, segmentTape: tape }
      )
    );
    expect(tape.finish().some(({ kind }) => kind === Kind.DocumentCreate)).toBe(
      false
    );
  });

  it("accepts a versioned receipt only when its emitted object came from the create call", () => {
    const tape = new SegmentTape();
    const code =
      'const old = await tools.mcp__closedloop__get_document({slug:"PLN-800"}); const created = await tools.mcp__closedloop__create_document({title:"Example"}); text(JSON.stringify({created, old}));';
    tape.observe("response_item", customCall("wrapper", code), 2);
    tape.observe(
      "response_item",
      customResult("wrapper", [
        JSON.stringify({
          old: { structuredContent: document("PLN-800") },
          created: { structuredContent: document("PLN-801") },
        }),
      ]),
      4
    );
    expect(tape.finish()).toContainEqual(
      expect.objectContaining({
        kind: Kind.DocumentCreate,
        call: 2,
        line: 4,
        targets: ["PLN-801"],
      })
    );
    expect(
      tape.finish().filter(({ kind }) => kind === Kind.DocumentCreate)
    ).toHaveLength(1);
  });

  it.each([
    [
      'const old = await tools.mcp__closedloop__get_document({slug:"PLN-800"}); const created = await tools.mcp__closedloop__create_document({title:"Example"}); text(JSON.stringify({created: old}));',
      { created: { structuredContent: document("PLN-800") } },
    ],
    [
      'const created = await tools.mcp__closedloop__create_document({title:"Example"}); text(JSON.stringify(created));',
      {
        structuredContent: {
          slug: "PLN-800",
          id: "plan-native-id",
          status: "DRAFT",
        },
      },
    ],
    [
      'const created = await tools.mcp__closedloop__create_document({title:"Example"}); text(JSON.stringify({created}));',
      {
        created: {
          structuredContent: {
            slug: "PLN-800",
            id: "plan-native-id",
            status: "DRAFT",
          },
        },
      },
    ],
  ])(
    "rejects a sibling readback or an unversioned create result",
    (code, resultValue) => {
      const tape = new SegmentTape();
      tape.observe("response_item", customCall("wrapper", code), 2);
      tape.observe(
        "response_item",
        customResult("wrapper", [JSON.stringify(resultValue)]),
        4
      );
      expect(
        tape.finish().some(({ kind }) => kind === Kind.DocumentCreate)
      ).toBe(false);
    }
  );

  it("admits a versioned direct create return", () => {
    const tape = new SegmentTape();
    const code =
      'const created = await tools.mcp__closedloop__create_document({title:"Example"}); text(JSON.stringify(created));';
    tape.observe("response_item", customCall("wrapper", code), 2);
    tape.observe(
      "response_item",
      customResult("wrapper", [
        JSON.stringify({ structuredContent: document("PLN-800") }),
      ]),
      4
    );
    expect(tape.finish()).toContainEqual(
      expect.objectContaining({
        kind: Kind.DocumentCreate,
        targets: ["PLN-800"],
      })
    );
  });

  it("emits an identical directive again after a malformed-record gap", () => {
    const tape = new SegmentTape();
    tape.observe("user", user("Implement ISS-501."), 1);
    tape.boundary(2);
    tape.observe("user", user("Implement ISS-501."), 3);
    expect(
      tape
        .finish()
        .filter(({ kind }) => kind === Kind.Directive)
        .map(({ line }) => line)
    ).toEqual([1, 3]);
  });

  it.each([
    [Kind.Directive, [" "]],
    [Kind.PullRead, ["ISS-501"]],
    [Kind.Number, ["#5"]],
    [Kind.DocumentRead, ["org/repo#4"]],
    [Kind.FileWrite, ["/tmp/plan.md"]],
    [Kind.Directive, ["ISS-501", "ISS-502"]],
    [Kind.Gap, ["ISS-501"]],
  ] as const)(
    "rejects malformed persisted %s target identity or count",
    (kind, targets) => {
      expect(
        segmentEventSchema.safeParse({ line: 1, kind, targets }).success
      ).toBe(false);
    }
  );

  it.each([
    [Kind.Ambiguous, ["ISS-501"]],
    [Kind.Checkout, []],
    [Kind.PullCreate, ["org/repo#5"]],
    [Kind.Number, ["5"]],
    [Kind.FileWrite, ["plan.md"]],
  ] as const)("accepts a valid persisted %s observation", (kind, targets) => {
    expect(
      segmentEventSchema.safeParse({ line: 1, kind, targets }).success
    ).toBe(true);
  });
});

function user(content: string) {
  return { message: { content } };
}

function call(callId: string, name: string, args: Record<string, unknown>) {
  return {
    payload: {
      type: "function_call",
      name,
      call_id: callId,
      arguments: JSON.stringify(args),
    },
  };
}

function result(callId: string, output: string) {
  return { payload: { type: "function_call_output", call_id: callId, output } };
}

function customCall(callId: string, code: string) {
  return {
    payload: {
      type: "custom_tool_call",
      name: "exec",
      call_id: callId,
      input: code,
    },
  };
}

function customResult(
  callId: string,
  outputs: readonly string[],
  kind = "text"
) {
  return {
    payload: {
      type: "custom_tool_call_output",
      call_id: callId,
      output: outputs.map((text) => ({ type: kind, text })),
    },
  };
}

function document(slug: string) {
  return { slug, id: `${slug}-native-id`, latestVersion: 1, status: "DRAFT" };
}

function codexRow(kind: string, row: { payload: Record<string, unknown> }) {
  return { type: kind, ...row };
}

function codexItem(
  tool: string,
  id: string,
  structuredContent: ReturnType<typeof document>,
  isError = false
) {
  return {
    type: "event_msg",
    payload: {
      type: "item_completed",
      item: {
        type: "McpToolCall",
        id,
        server: "closedloop",
        tool,
        status: "completed",
        arguments: {},
        result: { structuredContent, isError },
      },
    },
  };
}
