import type { MentionRange } from "@repo/api/src/types/comment-mention-range";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import type { MentionUser } from "../../lib/mentions";
import { MentionComposer } from "../mention-composer";

const GRACE_A: MentionUser = {
  id: "u-grace-a",
  firstName: "Grace",
  lastName: "Hopper",
  email: "grace.a@example.com",
  avatarUrl: null,
  active: true,
};
const GRACE_B: MentionUser = {
  ...GRACE_A,
  id: "u-grace-b",
  email: "grace.b@example.com",
};
const MEMBERS = [GRACE_A, GRACE_B];
const GRACE_A_OPTION = /grace\.a@example\.com/;
const GRACE_B_OPTION = /grace\.b@example\.com/;
const ADA: MentionUser = {
  id: "u-ada",
  firstName: "Ada",
  lastName: "Lovelace",
  email: "ada@example.com",
  avatarUrl: null,
  active: true,
};
const ANN_A: MentionUser = {
  id: "u-ann-a",
  firstName: "Ann",
  lastName: null,
  email: "ann.a@example.com",
  avatarUrl: null,
  active: true,
};
const ANN_B: MentionUser = {
  ...ANN_A,
  id: "u-ann-b",
  email: "ann.b@example.com",
};
const ADA_OPTION = /ada@example\.com/;
const ANN_A_OPTION = /ann\.a@example\.com/;
const ANN_B_OPTION = /ann\.b@example\.com/;

describe("MentionComposer mention ranges (PLN-2257 T-4.2)", () => {
  it("submits two members who share a display name as distinct ids at their own positions", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<MentionComposer members={MEMBERS} onSubmit={onSubmit} />);

    await pickBothGraces(user);
    await user.click(screen.getByRole("button", { name: "Comment" }));

    expect(onSubmit).toHaveBeenCalledExactlyOnceWith({
      body: "@Grace Hopper and @Grace Hopper",
      mentions: ["u-grace-a", "u-grace-b"],
      mentionRanges: [
        { userId: "u-grace-a", start: 0, end: 13 },
        { userId: "u-grace-b", start: 18, end: 31 },
      ],
    });
  });

  it("drops the range and the id of a token the author deletes into", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<MentionComposer members={MEMBERS} onSubmit={onSubmit} />);

    await pickBothGraces(user);
    await user.keyboard("{Backspace}{Backspace}");
    await user.click(screen.getByRole("button", { name: "Comment" }));

    expect(onSubmit).toHaveBeenCalledExactlyOnceWith({
      body: "@Grace Hopper and @Grace Hoppe",
      mentions: ["u-grace-a"],
      mentionRanges: [{ userId: "u-grace-a", start: 0, end: 13 }],
    });
  });

  it("keeps the second member when the author deletes the first of two identical tokens", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<MentionComposer members={MEMBERS} onSubmit={onSubmit} />);
    const textbox = screen.getByRole("textbox");

    await user.type(textbox, "@gra");
    await user.click(
      await screen.findByRole("option", { name: GRACE_A_OPTION })
    );
    await user.type(textbox, "@gra");
    await user.click(
      await screen.findByRole("option", { name: GRACE_B_OPTION })
    );
    await user.type(textbox, "{Backspace}", {
      initialSelectionStart: 0,
      initialSelectionEnd: "@Grace Hopper ".length,
    });
    await user.click(screen.getByRole("button", { name: "Comment" }));

    expect(onSubmit).toHaveBeenCalledExactlyOnceWith({
      body: "@Grace Hopper",
      mentions: ["u-grace-b"],
      mentionRanges: [{ userId: "u-grace-b", start: 0, end: 13 }],
    });
  });

  it("seeds an edit from its stored ranges, keeping each member on its own token", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(
      <MentionComposer
        defaultValue="  @Grace Hopper and @Grace Hopper"
        initialMentionRanges={[
          { userId: "u-grace-b", start: 2, end: 15 },
          { userId: "u-grace-a", start: 20, end: 33 },
        ]}
        initialMentions={MEMBERS}
        members={MEMBERS}
        onSubmit={onSubmit}
      />
    );

    await user.click(screen.getByRole("textbox"));
    await user.keyboard("{End} ok");
    await user.click(screen.getByRole("button", { name: "Comment" }));

    expect(onSubmit).toHaveBeenCalledExactlyOnceWith({
      body: "@Grace Hopper and @Grace Hopper ok",
      mentions: ["u-grace-b", "u-grace-a"],
      mentionRanges: [
        { userId: "u-grace-b", start: 0, end: 13 },
        { userId: "u-grace-a", start: 18, end: 31 },
      ],
    });
  });

  it("reports the ranges with every change to a host that keeps the draft", async () => {
    const user = userEvent.setup();
    const changes: [string, string[], MentionRange[]][] = [];
    function Owner() {
      const [value, setValue] = useState("");
      return (
        <MentionComposer
          members={MEMBERS}
          onSubmit={vi.fn()}
          onValueChange={(next, mentions, mentionRanges) => {
            changes.push([next, mentions, mentionRanges]);
            setValue(next);
          }}
          value={value}
        />
      );
    }
    render(<Owner />);

    await pickBothGraces(user);

    expect(changes.at(-1)).toEqual([
      "@Grace Hopper and @Grace Hopper ",
      ["u-grace-a", "u-grace-b"],
      [
        { userId: "u-grace-a", start: 0, end: 13 },
        { userId: "u-grace-b", start: 18, end: 31 },
      ],
    ]);
  });

  it("restores a mention when an undo restores its token", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<MentionComposer members={[ADA]} onSubmit={onSubmit} />);
    const textbox = screen.getByRole("textbox");

    await user.type(textbox, "@ada");
    await user.click(await screen.findByRole("option", { name: ADA_OPTION }));
    await user.keyboard("{Backspace}{Backspace}");
    fireEvent.change(textbox, { target: { value: "@Ada Lovelace " } });
    await user.click(screen.getByRole("button", { name: "Comment" }));

    expect(onSubmit).toHaveBeenCalledExactlyOnceWith({
      body: "@Ada Lovelace",
      mentions: ["u-ada"],
      mentionRanges: [{ userId: "u-ada", start: 0, end: 13 }],
    });
  });

  it("keeps a mention that is cut and pasted elsewhere", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<MentionComposer members={[ADA]} onSubmit={onSubmit} />);
    const textbox = screen.getByRole<HTMLTextAreaElement>("textbox");

    await user.type(textbox, "@ada");
    await user.click(await screen.findByRole("option", { name: ADA_OPTION }));
    await user.type(textbox, "please check");
    textbox.setSelectionRange(0, "@Ada Lovelace please ".length);
    await user.cut();
    await user.type(textbox, " ", {
      initialSelectionStart: "check".length,
      initialSelectionEnd: "check".length,
    });
    await user.paste();
    await user.click(screen.getByRole("button", { name: "Comment" }));

    expect(onSubmit).toHaveBeenCalledExactlyOnceWith({
      body: "check @Ada Lovelace please",
      mentions: ["u-ada"],
      mentionRanges: [{ userId: "u-ada", start: 6, end: 19 }],
    });
  });

  it("submits only the member re-picked over a one-word token", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<MentionComposer members={[ANN_A, ANN_B]} onSubmit={onSubmit} />);
    const textbox = screen.getByRole("textbox");

    await user.type(textbox, "@ann");
    await user.click(await screen.findByRole("option", { name: ANN_A_OPTION }));
    await user.pointer({
      keys: "[MouseLeft]",
      target: textbox,
      offset: "@Ann".length,
    });
    await user.click(await screen.findByRole("option", { name: ANN_B_OPTION }));
    await user.click(screen.getByRole("button", { name: "Comment" }));

    expect(onSubmit).toHaveBeenCalledExactlyOnceWith({
      body: "@Ann",
      mentions: ["u-ann-b"],
      mentionRanges: [{ userId: "u-ann-b", start: 0, end: 4 }],
    });
  });
});

async function pickBothGraces(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("textbox"));
  await user.type(screen.getByRole("textbox"), "@gra");
  await user.click(await screen.findByRole("option", { name: GRACE_A_OPTION }));
  await user.type(screen.getByRole("textbox"), "and @gra");
  await user.click(await screen.findByRole("option", { name: GRACE_B_OPTION }));
}
