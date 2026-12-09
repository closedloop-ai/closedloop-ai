import {
  COMMAND_ARGS_TAG,
  COMMAND_MESSAGE_TAG,
  COMMAND_NAME_TAG,
} from "@repo/lib/harness/claude/slash-command-invocation";
import { fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import {
  containsHarnessTag,
  parseTraceParts,
} from "../trace-harness-tag-parse";
import {
  renderCommandPart,
  renderTraceEventContent,
  renderTraceLinks,
  TraceCommandChip,
  TraceTagChip,
} from "../trace-harness-tags";

const wrap = (tag: string, inner: string) => `<${tag}>${inner}</${tag}>`;

const RESUME_RUN = [
  wrap(COMMAND_NAME_TAG, "/resume"),
  wrap(COMMAND_MESSAGE_TAG, "resume"),
  wrap(COMMAND_ARGS_TAG, ""),
].join("\n");

const plainValue = (value: string): ReactNode => (
  <span data-testid="value">{value}</span>
);

describe("parseTraceParts", () => {
  it("returns one markdown part for text with no tags", () => {
    expect(parseTraceParts("hello **world**")).toEqual([
      { id: 0, kind: "md", text: "hello **world**" },
    ]);
  });

  it("returns no parts for empty or whitespace-only text", () => {
    expect(parseTraceParts("")).toEqual([]);
    expect(parseTraceParts("  \n ")).toEqual([]);
  });

  it("splits prose around a paired tag and trims its inner text", () => {
    const text = `before ${wrap("local-command-stdout", "\n out \n")} after`;
    expect(parseTraceParts(text)).toEqual([
      { id: 0, kind: "md", text: "before " },
      { id: 7, inner: "out", kind: "tag", name: "local-command-stdout" },
      {
        id: text.indexOf(" after"),
        kind: "md",
        text: " after",
      },
    ]);
  });

  it("drops whitespace-only prose between adjacent tags", () => {
    const parts = parseTraceParts(
      `${wrap("system-reminder", "a")}  ${wrap("local-command-caveat", "b")}`
    );
    expect(parts.map((part) => part.kind)).toEqual(["tag", "tag"]);
  });

  it("leaves unhyphenated tags and generics as markdown", () => {
    const text = "<div>x</div> and Array<string>";
    expect(parseTraceParts(text)).toEqual([{ id: 0, kind: "md", text }]);
  });

  it("does not fold a tag inside a fenced block", () => {
    const text = `\`\`\`\n${wrap("system-reminder", "x")}\n\`\`\``;
    expect(parseTraceParts(text)).toEqual([{ id: 0, kind: "md", text }]);
  });

  it("does not fold a tag inside inline code that ends the text", () => {
    const text = `see \`${wrap("system-reminder", "x")}\``;
    expect(parseTraceParts(text)).toEqual([{ id: 0, kind: "md", text }]);
  });

  it("folds the tail from an opener inside inline code when text follows the code", () => {
    const text = `see \`${wrap("system-reminder", "x")}\` here`;
    expect(parseTraceParts(text)).toEqual([
      { id: 0, kind: "md", text: "see `" },
      {
        id: 5,
        inner: "x</system-reminder>` here",
        kind: "tag",
        name: "system-reminder",
      },
    ]);
  });

  it("folds a tag that sits outside code while skipping one inside", () => {
    const text = `\`${wrap("system-reminder", "in")}\` ${wrap("system-reminder", "out")}`;
    const parts = parseTraceParts(text);
    expect(parts.map((part) => part.kind)).toEqual(["md", "tag"]);
    expect(parts[1]).toMatchObject({ inner: "out", name: "system-reminder" });
  });

  it("folds an unterminated opener to end of text and keeps prose before it", () => {
    const text = "lead <local-command-stdout>cut off";
    expect(parseTraceParts(text)).toEqual([
      { id: 0, kind: "md", text: "lead " },
      { id: 5, inner: "cut off", kind: "tag", name: "local-command-stdout" },
    ]);
  });

  it("folds an unterminated opener after a paired tag", () => {
    const text = `${wrap("system-reminder", "a")} <local-command-stdout>tail`;
    const parts = parseTraceParts(text);
    expect(parts.map((part) => part.kind)).toEqual(["tag", "tag"]);
    expect(parts[1]).toMatchObject({
      inner: "tail",
      name: "local-command-stdout",
    });
  });

  it("does not fold an unterminated opener inside a fence", () => {
    const text = "```\n<local-command-stdout>cut off\n```";
    expect(parseTraceParts(text)).toEqual([{ id: 0, kind: "md", text }]);
  });

  it("folds a slash-command run into one command part with null args", () => {
    expect(parseTraceParts(RESUME_RUN)).toEqual([
      {
        args: null,
        id: 0,
        kind: "command",
        message: "resume",
        name: "/resume",
      },
    ]);
  });

  it("keeps prose around a command and carries its args", () => {
    const run = [
      wrap(COMMAND_NAME_TAG, "/review"),
      wrap(COMMAND_ARGS_TAG, "--fix"),
    ].join("");
    const parts = parseTraceParts(`go ${run} done`);
    expect(parts).toEqual([
      { id: 0, kind: "md", text: "go " },
      {
        args: "--fix",
        id: 3,
        kind: "command",
        message: null,
        name: "/review",
      },
      { id: 3 + run.length, kind: "md", text: " done" },
    ]);
  });

  it("keeps a whitespace-only command name as a generic tag chip", () => {
    const parts = parseTraceParts(wrap(COMMAND_NAME_TAG, "   "));
    expect(parts).toEqual([
      { id: 0, inner: "", kind: "tag", name: COMMAND_NAME_TAG },
    ]);
  });

  it("does not treat a command run inside inline code as an invocation", () => {
    const text = `\`${wrap(COMMAND_NAME_TAG, "/resume")}\``;
    expect(parseTraceParts(text)).toEqual([{ id: 0, kind: "md", text }]);
  });

  it("lets an enclosing wrapper win over a command nested inside it", () => {
    const text = wrap(
      "local-command-stdout",
      `x ${wrap(COMMAND_NAME_TAG, "/a")} y`
    );
    const parts = parseTraceParts(text);
    expect(parts).toHaveLength(1);
    expect(parts[0]).toMatchObject({
      kind: "tag",
      name: "local-command-stdout",
    });
    expect(parts[0]).toMatchObject({
      inner: `x ${wrap(COMMAND_NAME_TAG, "/a")} y`,
    });
  });

  it("emits two commands for two back-to-back invocations", () => {
    const one = wrap(COMMAND_NAME_TAG, "/a");
    const two = wrap(COMMAND_NAME_TAG, "/b");
    const parts = parseTraceParts(`${one}\n${two}`);
    expect(parts.map((part) => part.kind)).toEqual(["command", "command"]);
    expect(
      parts.map((part) => (part.kind === "command" ? part.name : ""))
    ).toEqual(["/a", "/b"]);
  });
});

describe("containsHarnessTag", () => {
  it("is false for plain markdown and empty text", () => {
    expect(containsHarnessTag("just prose")).toBe(false);
    expect(containsHarnessTag("")).toBe(false);
  });

  it("is true for a wrapper tag, a command run and an unterminated opener", () => {
    expect(containsHarnessTag(wrap("system-reminder", "x"))).toBe(true);
    expect(containsHarnessTag(RESUME_RUN)).toBe(true);
    expect(containsHarnessTag("<local-command-stdout>cut")).toBe(true);
  });

  it("is false when the only tag is inside code", () => {
    expect(containsHarnessTag(`\`${wrap("system-reminder", "x")}\``)).toBe(
      false
    );
  });
});

describe("TraceTagChip", () => {
  const renderInner = (inner: string) => <p>{`inner:${inner}`}</p>;

  it.each([
    ["local-command-stdout", "Command output"],
    ["local-command-stderr", "Command error output"],
    ["local-command-caveat", "Caveat"],
    ["command-name", "Command"],
    ["command-message", "Command message"],
    ["command-args", "Command arguments"],
    ["system-reminder", "System reminder"],
    ["some-unmapped-tag", "some-unmapped-tag"],
  ])("labels %s as %s", (name, label) => {
    render(<TraceTagChip inner="x" name={name} renderInner={renderInner} />);
    expect(screen.getByRole("button").textContent).toBe(label);
  });

  it("starts collapsed and toggles its body and aria-expanded", () => {
    render(
      <TraceTagChip
        inner="hello"
        name="system-reminder"
        renderInner={renderInner}
      />
    );
    const toggle = screen.getByRole("button");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("inner:hello")).toBeNull();

    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("inner:hello")).toBeTruthy();
    expect(toggle.parentElement?.className).toContain("open");

    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("inner:hello")).toBeNull();
    expect(toggle.parentElement?.className).not.toContain("open");
  });

  it("passes onJump through to renderInner", () => {
    const onJump = vi.fn();
    const spy = vi.fn(renderInner);
    render(
      <TraceTagChip
        inner="hello"
        name="system-reminder"
        onJump={onJump}
        renderInner={spy}
      />
    );
    fireEvent.click(screen.getByRole("button"));
    expect(spy).toHaveBeenCalledWith("hello", onJump);
  });

  it("stays a disclosure with an empty body when inner is empty", () => {
    const spy = vi.fn(renderInner);
    render(<TraceTagChip inner="" name="command-args" renderInner={spy} />);
    fireEvent.click(screen.getByRole("button"));
    expect(screen.getByRole("button").getAttribute("aria-expanded")).toBe(
      "true"
    );
    expect(spy).not.toHaveBeenCalled();
  });

  it("does not bubble the toggle click to a clickable parent", () => {
    const onParentClick = vi.fn();
    render(
      <TraceTagChip
        inner="x"
        name="system-reminder"
        renderInner={renderInner}
      />
    );
    document.body.addEventListener("click", onParentClick);
    onTestFinished(() =>
      document.body.removeEventListener("click", onParentClick)
    );
    fireEvent.click(screen.getByRole("button"));
    expect(onParentClick).not.toHaveBeenCalled();
  });
});

describe("TraceCommandChip", () => {
  it("is a static head when there is nothing to expand", () => {
    render(
      <TraceCommandChip
        args={null}
        message="resume"
        name="/resume"
        renderValue={plainValue}
      />
    );
    expect(screen.queryByRole("button")).toBeNull();
    const label = screen.getByText("/resume");
    expect(label.className).toContain("st-tag-name-cmd");
    expect(label.parentElement?.className).toContain("st-tag-head-static");
  });

  it("drops a message that merely restates the command, with or without the slash", () => {
    render(
      <TraceCommandChip
        args={null}
        message="/resume"
        name="/resume"
        renderValue={plainValue}
      />
    );
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("shows short args in the head with a title and no detail row", () => {
    render(
      <TraceCommandChip
        args={"x".repeat(32)}
        message={null}
        name="/review"
        renderValue={plainValue}
      />
    );
    const args = screen.getByText("x".repeat(32));
    expect(args.getAttribute("title")).toBe("x".repeat(32));
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("offers an Arguments row once args exceed 32 characters", () => {
    const longArgs = "y".repeat(33);
    render(
      <TraceCommandChip
        args={longArgs}
        message={null}
        name="/review"
        renderValue={plainValue}
      />
    );
    const toggle = screen.getByRole("button");
    expect(screen.queryByText("Arguments")).toBeNull();
    fireEvent.click(toggle);
    expect(screen.getByText("Arguments").tagName).toBe("DT");
    expect(screen.getByTestId("value").textContent).toBe(longArgs);
  });

  it("offers a Message row when the message says something new", () => {
    render(
      <TraceCommandChip
        args={null}
        message="run the review"
        name="/review"
        renderValue={plainValue}
      />
    );
    fireEvent.click(screen.getByRole("button"));
    expect(screen.getByText("Message").tagName).toBe("DT");
    expect(screen.getByTestId("value").textContent).toBe("run the review");
  });

  it("lists Message before Arguments and passes onJump to renderValue", () => {
    const onJump = vi.fn();
    const renderValue = vi.fn(plainValue);
    const longArgs = "z".repeat(40);
    render(
      <TraceCommandChip
        args={longArgs}
        message="custom message"
        name="/review"
        onJump={onJump}
        renderValue={renderValue}
      />
    );
    fireEvent.click(screen.getByRole("button"));
    const labels = screen.getAllByRole("term").map((node) => node.textContent);
    expect(labels).toEqual(["Message", "Arguments"]);
    expect(renderValue).toHaveBeenNthCalledWith(1, "custom message", onJump);
    expect(renderValue).toHaveBeenNthCalledWith(2, longArgs, onJump);
  });

  it("treats a message that is only whitespace around the command as a restatement", () => {
    render(
      <TraceCommandChip
        args={null}
        message="  /resume "
        name="/resume"
        renderValue={plainValue}
      />
    );
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("renderCommandPart", () => {
  it("renders the chip for a command part with the supplied value renderer", () => {
    render(
      renderCommandPart(
        {
          args: "w".repeat(40),
          id: 0,
          kind: "command",
          message: null,
          name: "/go",
        },
        undefined,
        plainValue
      )
    );
    fireEvent.click(screen.getByRole("button"));
    expect(screen.getByText("/go")).toBeTruthy();
    expect(screen.getByTestId("value").textContent).toBe("w".repeat(40));
  });
});

describe("renderTraceLinks", () => {
  it("returns the text unchanged without an onJump handler", () => {
    expect(renderTraceLinks("see #12 now")).toBe("see #12 now");
  });

  it("turns #row references into buttons that jump to that row", () => {
    const onJump = vi.fn();
    render(<p>{renderTraceLinks("see #12 and #7.", onJump)}</p>);
    const buttons = screen.getAllByRole("button");
    expect(buttons.map((button) => button.textContent)).toEqual(["#12", "#7"]);
    fireEvent.click(buttons[0]);
    expect(onJump).toHaveBeenCalledWith(12);
    fireEvent.click(buttons[1]);
    expect(onJump).toHaveBeenLastCalledWith(7);
    expect(onJump).toHaveBeenCalledTimes(2);
  });

  it("keeps the text before, between and after the links", () => {
    const { container } = render(
      <p>{renderTraceLinks("a #1 b #2 c", vi.fn())}</p>
    );
    expect(container.textContent).toBe("a #1 b #2 c");
  });

  it("renders text with no references as plain text when onJump is set", () => {
    const { container } = render(
      <p>{renderTraceLinks("nothing here", vi.fn())}</p>
    );
    expect(container.textContent).toBe("nothing here");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("renders a leading reference with no text before it", () => {
    const { container } = render(<p>{renderTraceLinks("#3", vi.fn())}</p>);
    expect(container.textContent).toBe("#3");
    expect(screen.getAllByRole("button")).toHaveLength(1);
  });

  it("returns the empty text itself when there is nothing to render", () => {
    expect(renderTraceLinks("", vi.fn())).toBe("");
  });

  it("prevents default and stops propagation on a jump click", () => {
    const onParentClick = vi.fn();
    const onJump = vi.fn();
    render(<p>{renderTraceLinks("#5", onJump)}</p>);
    document.body.addEventListener("click", onParentClick);
    onTestFinished(() =>
      document.body.removeEventListener("click", onParentClick)
    );
    const notPrevented = fireEvent.click(screen.getByRole("button"));
    expect(notPrevented).toBe(false);
    expect(onJump).toHaveBeenCalledWith(5);
    expect(onParentClick).not.toHaveBeenCalled();
  });
});

describe("renderTraceEventContent", () => {
  it("short-circuits plain text to rendered links", () => {
    expect(renderTraceEventContent("plain #3")).toBe("plain #3");
    const onJump = vi.fn();
    render(<p>{renderTraceEventContent("plain #3", onJump)}</p>);
    fireEvent.click(screen.getByRole("button", { name: "#3" }));
    expect(onJump).toHaveBeenCalledWith(3);
  });

  it("folds a wrapper into a labelled chip and keeps jump links in prose and chip body", () => {
    const onJump = vi.fn();
    render(
      <p>
        {renderTraceEventContent(
          `see #1 ${wrap("local-command-stdout", "row #2")}`,
          onJump
        )}
      </p>
    );
    fireEvent.click(screen.getByRole("button", { name: "#1" }));
    expect(onJump).toHaveBeenLastCalledWith(1);

    fireEvent.click(screen.getByRole("button", { name: "Command output" }));
    fireEvent.click(screen.getByRole("button", { name: "#2" }));
    expect(onJump).toHaveBeenLastCalledWith(2);
  });

  it("renders a slash command as a command chip with args in the head", () => {
    render(
      <p>
        {renderTraceEventContent(
          [
            wrap(COMMAND_NAME_TAG, "/review"),
            wrap(COMMAND_ARGS_TAG, "--fix"),
          ].join("")
        )}
      </p>
    );
    expect(screen.getByText("/review")).toBeTruthy();
    expect(screen.getByText("--fix").getAttribute("title")).toBe("--fix");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("renders an unterminated wrapper as a chip, not raw XML", () => {
    const { container } = render(
      <p>{renderTraceEventContent("<local-command-stdout>cut off")}</p>
    );
    expect(container.textContent).toBe("Command output");
    fireEvent.click(screen.getByRole("button"));
    expect(container.textContent).toContain("cut off");
    expect(container.textContent).not.toContain("<local-command-stdout>");
  });
});
