import { describe, expect, it } from "vitest";
import { ownerPathFor, ownerSlotFor } from "../owner-routing";
import { ownerUrlFor } from "../owner-url";
import { pickOwnerSlot } from "../pick-owner";

const NAMES = Array.from({ length: 400 }, (_, index) => `room-${index}`);
const FOUR = [0, 1, 2, 3];

describe("pickOwnerSlot", () => {
  it("names the same slot for the same document every time", () => {
    for (const name of NAMES) {
      expect(pickOwnerSlot(name, FOUR)).toBe(pickOwnerSlot(name, FOUR));
    }
  });

  it("does not depend on the order the slots are listed in", () => {
    for (const name of NAMES) {
      expect(pickOwnerSlot(name, [3, 1, 0, 2])).toBe(pickOwnerSlot(name, FOUR));
    }
  });

  it("moves only the documents of the slot that left", () => {
    const moved = NAMES.filter(
      (name) => pickOwnerSlot(name, FOUR) !== pickOwnerSlot(name, [0, 1, 3])
    );

    expect(moved.length).toBeGreaterThan(0);
    for (const name of moved) {
      expect(pickOwnerSlot(name, FOUR)).toBe(2);
    }
  });

  it("moves only the documents the slot that joined takes", () => {
    for (const name of NAMES) {
      const after = pickOwnerSlot(name, FOUR);
      if (after !== 3) {
        expect(pickOwnerSlot(name, [0, 1, 2])).toBe(after);
      }
    }
  });

  it("spreads documents over every slot", () => {
    const counts = new Map<number | undefined, number>();
    for (const name of NAMES) {
      const slot = pickOwnerSlot(name, FOUR);
      counts.set(slot, (counts.get(slot) ?? 0) + 1);
    }

    expect([...counts.keys()].sort()).toEqual(FOUR);
  });

  it("names no slot when there are none", () => {
    expect(pickOwnerSlot("room-1", [])).toBeUndefined();
  });
});

describe("routing to an owner", () => {
  const owners = [
    { slot: 0, draining: false },
    { slot: 1, draining: true },
    { slot: 2, draining: false },
  ];

  it("never picks a draining owner", () => {
    for (const name of NAMES) {
      expect(ownerSlotFor(name, owners)).not.toBe(1);
    }
  });

  it("names no owner when every one is draining", () => {
    expect(
      ownerSlotFor("room-1", [{ slot: 0, draining: true }])
    ).toBeUndefined();
  });

  it("addresses a document command to its owner's internal prefix", () => {
    const name = NAMES.find((each) => ownerSlotFor(each, owners) === 2) ?? "";

    expect(ownerPathFor(`/internal/documents/${name}/text`, owners)).toBe(
      `/internal/o/2/documents/${name}/text`
    );
  });

  it("leaves a path that names no document alone", () => {
    expect(ownerPathFor("/internal/documents", owners)).toBe(
      "/internal/documents"
    );
    expect(ownerPathFor("/internal/revoke", owners)).toBe("/internal/revoke");
  });

  it("leaves every path alone when no owner takes documents", () => {
    expect(ownerPathFor("/internal/documents/room-1/text", [])).toBe(
      "/internal/documents/room-1/text"
    );
  });

  it("builds the owner's socket address from the public URL", () => {
    const name = NAMES.find((each) => ownerSlotFor(each, owners) === 0) ?? "";

    expect(ownerUrlFor(name, "wss://doc-sync.example/", owners)).toBe(
      "wss://doc-sync.example/o/0"
    );
    expect(ownerUrlFor(name, "wss://doc-sync.example", [])).toBeUndefined();
  });
});
