import { afterEach, describe, expect, it } from "vitest";
import {
  findListCard,
  listRendersCards,
} from "../stories/surfaces-v2/fixtures/bulk-tag-fixtures";

const hosts: HTMLElement[] = [];

function mount(html: string): HTMLElement {
  const host = document.createElement("div");
  host.innerHTML = html;
  document.body.append(host);
  hosts.push(host);
  return host;
}

afterEach(() => {
  for (const host of hosts.splice(0)) {
    host.remove();
  }
});

const CARD = (id: string) =>
  `<div role="group" data-grid-card-id="${id}"></div>`;

describe("listRendersCards", () => {
  it("reports cards when a selectable card rendered, even beside grid rows", () => {
    const host = mount(`${CARD("s-1")}<div data-grid-row-id="s-1"></div>`);
    return expect(listRendersCards(host)).resolves.toBe(true);
  });

  it("reports rows when only grid rows rendered", () => {
    const host = mount('<div data-grid-row-id="s-1"></div>');
    return expect(listRendersCards(host)).resolves.toBe(false);
  });

  it("does not count a card without the group role as a selectable card", () => {
    const host = mount(
      '<div data-grid-card-id="s-1"></div><div data-grid-row-id="s-1"></div>'
    );
    return expect(listRendersCards(host)).resolves.toBe(false);
  });
});

describe("findListCard", () => {
  it("returns the selectable card with the id", async () => {
    const host = mount(`${CARD("s-1")}${CARD("s-2")}`);
    const card = await findListCard(host, "s-2");
    expect(card.getAttribute("data-grid-card-id")).toBe("s-2");
  });

  it("waits for a card that renders later", async () => {
    const host = mount("");
    const found = findListCard(host, "s-3");
    host.insertAdjacentHTML("beforeend", CARD("s-3"));
    await expect(found).resolves.toBe(
      host.querySelector('[data-grid-card-id="s-3"]')
    );
  });
});
