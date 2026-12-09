import { stubContainerWidthPx } from "@repo/app/test/mocks/container-width";
import { afterEach, beforeEach } from "vitest";

export function setupContainerWidthStub(widthPx = 1440): void {
  let restore: (() => void) | undefined;

  beforeEach(() => {
    restore = stubContainerWidthPx(widthPx);
  });

  afterEach(() => {
    restore?.();
    restore = undefined;
  });
}
