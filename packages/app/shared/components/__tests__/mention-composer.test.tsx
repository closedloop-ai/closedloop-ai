import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MentionComposer } from "../mention-composer";

const mockUseOrganizationUsers = vi.fn();

beforeEach(() => {
  mockUseOrganizationUsers.mockReturnValue({
    data: [
      {
        id: "u-ada",
        firstName: "Ada",
        lastName: "Lovelace",
        email: "ada@example.com",
        avatarUrl: null,
        active: true,
      },
      {
        id: "u-grace",
        firstName: "Grace",
        lastName: "Hopper",
        email: "grace@example.com",
        avatarUrl: null,
        active: true,
      },
      {
        id: "u-inactive",
        firstName: "Old",
        lastName: "Account",
        email: "old@example.com",
        avatarUrl: null,
        active: false,
      },
    ],
  });
});

describe("MentionComposer (FEA-3490)", () => {
  it("opens a filtered member picker on '@' and inserts the chosen mention", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(
      <MentionComposer
        members={mockUseOrganizationUsers().data}
        onCancel={vi.fn()}
        onSubmit={onSubmit}
      />
    );

    const textarea = screen.getByRole("textbox");
    await user.click(textarea);
    await user.type(textarea, "hey @ad");

    const list = await screen.findByTestId("mention-suggestions");
    expect(list).toHaveTextContent("Ada Lovelace");
    expect(list).not.toHaveTextContent("Grace Hopper");
    expect(list).not.toHaveTextContent("Old Account");

    await user.click(screen.getByText("Ada Lovelace"));

    expect((textarea as HTMLTextAreaElement).value).toBe("hey @Ada Lovelace ");
    expect(screen.queryByTestId("mention-suggestions")).not.toBeInTheDocument();

    await user.type(textarea, "take a look");
    await user.click(screen.getByRole("button", { name: "Comment" }));

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith({
      body: "hey @Ada Lovelace take a look",
      mentions: ["u-ada"],
      mentionRanges: [{ userId: "u-ada", start: 4, end: 17 }],
    });
  });

  it("drops a mention whose inserted label was deleted from the body", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(
      <MentionComposer
        members={mockUseOrganizationUsers().data}
        onCancel={vi.fn()}
        onSubmit={onSubmit}
      />
    );

    const textarea = screen.getByRole("textbox");
    await user.click(textarea);
    await user.type(textarea, "@ad");
    await user.click(await screen.findByText("Ada Lovelace"));
    await user.clear(textarea);
    await user.type(textarea, "never mind");
    await user.click(screen.getByRole("button", { name: "Comment" }));

    expect(onSubmit).toHaveBeenCalledWith({
      body: "never mind",
      mentions: [],
      mentionRanges: [],
    });
  });

  it("does not match a picked name as a prefix of a longer word", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    mockUseOrganizationUsers.mockReturnValue({
      data: [
        {
          id: "u-ada",
          firstName: "Ada",
          lastName: null,
          email: "ada@example.com",
          avatarUrl: null,
          active: true,
        },
      ],
    });
    render(
      <MentionComposer
        members={mockUseOrganizationUsers().data}
        onCancel={vi.fn()}
        onSubmit={onSubmit}
      />
    );

    const textarea = screen.getByRole("textbox");
    await user.click(textarea);
    await user.type(textarea, "@ad");
    await user.click(await screen.findByText("Ada"));
    await user.clear(textarea);
    await user.type(textarea, "@Adaline shipped it");
    await user.click(screen.getByRole("button", { name: "Comment" }));

    expect(onSubmit).toHaveBeenCalledWith({
      body: "@Adaline shipped it",
      mentions: [],
      mentionRanges: [],
    });
  });

  it("submits with no mentions for a plain comment", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(
      <MentionComposer
        members={mockUseOrganizationUsers().data}
        onCancel={vi.fn()}
        onSubmit={onSubmit}
      />
    );

    const textarea = screen.getByRole("textbox");
    await user.type(textarea, "just a note");
    await user.click(screen.getByRole("button", { name: "Comment" }));

    expect(onSubmit).toHaveBeenCalledWith({
      body: "just a note",
      mentions: [],
      mentionRanges: [],
    });
  });

  it("opens an empty picker when the '@' toolbar button is clicked", async () => {
    const user = userEvent.setup();
    render(
      <MentionComposer
        members={mockUseOrganizationUsers().data}
        onCancel={vi.fn()}
        onSubmit={vi.fn()}
      />
    );

    await user.click(screen.getByRole("button", { name: "Mention" }));

    const list = await screen.findByTestId("mention-suggestions");
    expect(list).toHaveTextContent("Ada Lovelace");
    expect(list).toHaveTextContent("Grace Hopper");
    expect(list).not.toHaveTextContent("Old Account");
  });

  it("portals the suggestion menu out of a clipping ancestor and positions it fixed", async () => {
    const user = userEvent.setup();
    render(
      <div data-testid="clipping-scroller" style={{ overflow: "hidden" }}>
        <MentionComposer
          members={mockUseOrganizationUsers().data}
          onCancel={vi.fn()}
          onSubmit={vi.fn()}
        />
      </div>
    );

    await user.click(screen.getByRole("button", { name: "Mention" }));
    const menu = await screen.findByTestId("mention-suggestions");

    const scroller = screen.getByTestId("clipping-scroller");
    expect(scroller).not.toContainElement(menu);
    expect(menu.parentElement).toBe(document.body);
    expect(menu).toHaveStyle({ position: "fixed" });
    expect(menu).toHaveTextContent("Ada Lovelace");
  });

  it("shows its menu as a listbox of members sized to the textarea", async () => {
    const user = userEvent.setup();
    render(
      <MentionComposer
        members={mockUseOrganizationUsers().data}
        onCancel={vi.fn()}
        onSubmit={vi.fn()}
      />
    );

    const textarea = screen.getByRole("textbox");
    await user.click(screen.getByRole("button", { name: "Mention" }));
    const menu = await screen.findByRole("listbox");

    expect(
      within(menu)
        .getAllByRole("option", { selected: true })
        .map((row) => row.textContent)
    ).toEqual(["AAda Lovelaceada@example.com"]);
    expect(
      within(menu)
        .getAllByRole("option")
        .map((row) => row.textContent)
    ).toEqual([
      "AAda Lovelaceada@example.com",
      "GGrace Hoppergrace@example.com",
    ]);
    const textareaWidth = textarea.getBoundingClientRect().width;
    expect(menu.style.width).toBe(`${textareaWidth}px`);
  });

  it("is a combobox pointing at the highlighted option only while the picker is open", async () => {
    const user = userEvent.setup();
    render(
      <MentionComposer
        members={mockUseOrganizationUsers().data}
        onCancel={vi.fn()}
        onSubmit={vi.fn()}
      />
    );
    const textarea = screen.getByRole("textbox");
    await user.click(textarea);
    await user.type(textarea, "@");
    const menu = await screen.findByRole("listbox");

    expect(screen.getByRole("combobox")).toBe(textarea);
    expect(textarea).toHaveAttribute("aria-expanded", "true");
    expect(textarea).toHaveAttribute("aria-autocomplete", "list");
    expect(textarea).toHaveAttribute("aria-controls", menu.id);
    expect(textarea.getAttribute("aria-activedescendant")).toBe(
      screen.getByRole("option", { selected: true }).id
    );
    await user.keyboard("{ArrowDown}");
    const active = globalThis.document.getElementById(
      textarea.getAttribute("aria-activedescendant") ?? ""
    );
    expect(active).toBe(screen.getByRole("option", { selected: true }));
    expect(active?.textContent).toContain("Grace Hopper");

    await user.keyboard("{Backspace}");

    expect(screen.queryByRole("listbox")).toBeNull();
    expect(screen.getByRole("textbox")).toBe(textarea);
    expect(textarea).not.toHaveAttribute("aria-activedescendant");
    expect(textarea).not.toHaveAttribute("aria-controls");
  });

  it("wraps its footer, keeping Cancel and Submit right-aligned", () => {
    render(<MentionComposer onCancel={vi.fn()} onSubmit={vi.fn()} />);

    const submitGroup = screen.getByRole("button", {
      name: "Comment",
    }).parentElement;
    expect(submitGroup).toHaveClass("ml-auto");
    expect(submitGroup?.parentElement).toHaveClass("flex-wrap");
  });

  it("moves the highlighted row with the arrow keys, wrapping, and picks it with Enter", async () => {
    const user = userEvent.setup();
    render(
      <MentionComposer
        members={mockUseOrganizationUsers().data}
        onCancel={vi.fn()}
        onSubmit={vi.fn()}
      />
    );
    const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;
    await user.click(textarea);
    await user.type(textarea, "hi @");
    await screen.findByRole("listbox");

    await user.keyboard("{ArrowDown}");
    expect(highlightedMember()).toBe("Grace Hopper");
    expect(textarea.selectionStart).toBe("hi @".length);
    await user.keyboard("{ArrowDown}");
    expect(highlightedMember()).toBe("Ada Lovelace");
    await user.keyboard("{ArrowUp}");
    expect(highlightedMember()).toBe("Grace Hopper");

    await user.keyboard("{Enter}");
    expect(textarea.value).toBe("hi @Grace Hopper ");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("starts the highlight over at the first row when the query changes", async () => {
    const user = userEvent.setup();
    render(
      <MentionComposer
        members={mockUseOrganizationUsers().data}
        onCancel={vi.fn()}
        onSubmit={vi.fn()}
      />
    );
    const textarea = screen.getByRole("textbox");
    await user.click(textarea);
    await user.type(textarea, "@");
    await screen.findByRole("listbox");
    await user.keyboard("{ArrowDown}");
    expect(highlightedMember()).toBe("Grace Hopper");

    await user.type(textarea, "a");

    expect(highlightedMember()).toBe("Ada Lovelace");
  });

  it("starts the highlight over at the first row when an earlier query comes back", async () => {
    const user = userEvent.setup();
    render(
      <MentionComposer
        members={mockUseOrganizationUsers().data}
        onCancel={vi.fn()}
        onSubmit={vi.fn()}
      />
    );
    const textarea = screen.getByRole("textbox");
    await user.click(textarea);
    await user.type(textarea, "@");
    await screen.findByRole("listbox");
    await user.keyboard("{ArrowDown}");
    expect(highlightedMember()).toBe("Grace Hopper");

    await user.type(textarea, "a");
    await user.keyboard("{Backspace}");

    expect(highlightedMember()).toBe("Ada Lovelace");
  });

  it("ignores a Cmd/Ctrl+Enter submit while a post is already in flight", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(
      <MentionComposer
        isPending
        members={mockUseOrganizationUsers().data}
        onCancel={vi.fn()}
        onSubmit={onSubmit}
      />
    );

    const textarea = screen.getByRole("textbox");
    await user.click(textarea);
    await user.type(textarea, "double submit");
    await user.keyboard("{Meta>}{Enter}{/Meta}");

    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("retains the draft when onSubmit rejects and clears it when it resolves", async () => {
    const user = userEvent.setup();
    const onSubmit = vi
      .fn()
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValueOnce(undefined);
    render(
      <MentionComposer
        members={mockUseOrganizationUsers().data}
        onCancel={vi.fn()}
        onSubmit={onSubmit}
      />
    );

    const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;
    await user.click(textarea);
    await user.type(textarea, "keep me");
    await user.click(screen.getByRole("button", { name: "Comment" }));

    await waitFor(() => expect(textarea.value).toBe("keep me"));

    await user.click(screen.getByRole("button", { name: "Comment" }));
    await waitFor(() => expect(textarea.value).toBe(""));
    expect(onSubmit).toHaveBeenCalledTimes(2);
  });

  it("leaves a controlled draft to its owner after a submit (PLN-2162 decision 4)", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    function Owner() {
      const [value, setValue] = useState("");
      return (
        <MentionComposer
          members={mockUseOrganizationUsers().data}
          onSubmit={onSubmit}
          onValueChange={setValue}
          value={value}
        />
      );
    }
    render(<Owner />);

    const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;
    await user.click(textarea);
    await user.type(textarea, "owner keeps this");
    await user.click(screen.getByRole("button", { name: "Comment" }));

    expect(onSubmit).toHaveBeenCalledExactlyOnceWith({
      body: "owner keeps this",
      mentions: [],
      mentionRanges: [],
    });
    expect(textarea.value).toBe("owner keeps this");
  });

  it("carries no picked mention past a controlled draft its owner cleared", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    function Owner() {
      const [value, setValue] = useState("");
      return (
        <MentionComposer
          members={mockUseOrganizationUsers().data}
          onSubmit={(payload) => {
            onSubmit(payload);
            setValue("");
          }}
          onValueChange={setValue}
          value={value}
        />
      );
    }
    render(<Owner />);

    const textarea = screen.getByRole("textbox");
    await user.click(textarea);
    await user.type(textarea, "@ad");
    await user.click(await screen.findByText("Ada Lovelace"));
    await user.click(screen.getByRole("button", { name: "Comment" }));
    await user.type(textarea, "@Ada Lovelace again");
    await user.click(screen.getByRole("button", { name: "Comment" }));

    expect(onSubmit.mock.calls.map(([payload]) => payload.mentions)).toEqual([
      ["u-ada"],
      [],
    ]);
  });

  it("keeps a controlled draft's picks while its owner keeps the text", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    function Owner() {
      const [value, setValue] = useState("");
      return (
        <MentionComposer
          members={mockUseOrganizationUsers().data}
          onSubmit={onSubmit}
          onValueChange={setValue}
          value={value}
        />
      );
    }
    render(<Owner />);

    const textarea = screen.getByRole("textbox");
    await user.click(textarea);
    await user.type(textarea, "@ad");
    await user.click(await screen.findByText("Ada Lovelace"));
    await user.click(screen.getByRole("button", { name: "Comment" }));
    await user.click(screen.getByRole("button", { name: "Comment" }));

    expect(onSubmit.mock.calls.map(([payload]) => payload.mentions)).toEqual([
      ["u-ada"],
      ["u-ada"],
    ]);
  });
});

function highlightedMember(): string | undefined {
  const row = screen.getByRole("option", { selected: true });
  return ["Ada Lovelace", "Grace Hopper"].find((name) =>
    row.textContent?.includes(name)
  );
}
