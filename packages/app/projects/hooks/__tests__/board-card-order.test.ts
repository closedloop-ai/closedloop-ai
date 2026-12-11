import { describe, expect, it } from "vitest";
import { orderBoardCards } from "../board-card-order";

function card(id: string) {
  return { artifact: { id } };
}

function ids(cards: readonly { artifact: { id: string } }[]) {
  return cards.map((entry) => entry.artifact.id);
}

describe("orderBoardCards", () => {
  it("orders the cards the root order names by that order", () => {
    expect(
      ids(orderBoardCards([card("c"), card("a"), card("b")], ["a", "b", "c"]))
    ).toEqual(["a", "b", "c"]);
  });

  it("keeps two cards tied on the root order in their incoming order", () => {
    expect(ids(orderBoardCards([card("x"), card("y")], ["a"]))).toEqual([
      "x",
      "y",
    ]);
    expect(ids(orderBoardCards([card("y"), card("x")], ["a"]))).toEqual([
      "y",
      "x",
    ]);
  });

  it("keeps two copies of one card, tied on the same root position, in their incoming order", () => {
    const first = { artifact: { id: "a" }, copy: 1 };
    const second = { artifact: { id: "a" }, copy: 2 };

    expect(
      orderBoardCards([first, second], ["a"]).map((entry) => entry.copy)
    ).toEqual([1, 2]);
    expect(
      orderBoardCards([second, first], ["a"]).map((entry) => entry.copy)
    ).toEqual([2, 1]);
  });
});
