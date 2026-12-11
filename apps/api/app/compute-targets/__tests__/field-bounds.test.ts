import { describe, expect, it } from "vitest";
import {
  ALLOWED_DIRECTORIES_MAX_COUNT,
  ALLOWED_DIRECTORY_MAX_LENGTH,
  MACHINE_NAME_MAX_LENGTH,
  SUPPORTED_OPERATION_MAX_LENGTH,
  SUPPORTED_OPERATIONS_MAX_COUNT,
} from "@/lib/compute-target-field-limits";
import { registerComputeTargetValidator } from "../validators";

const AT_LIMIT_NAME = "m".repeat(MACHINE_NAME_MAX_LENGTH);
const OVER_LIMIT_NAME = "m".repeat(MACHINE_NAME_MAX_LENGTH + 1);

function registerBody(overrides: Record<string, unknown> = {}) {
  return {
    machineName: "workstation",
    platform: "linux",
    supportedOperations: ["gateway.health"],
    ...overrides,
  };
}

describe("§5 machineName", () => {
  it("REST register accepts at the bound and refuses one over", () => {
    expect(
      registerComputeTargetValidator.safeParse(
        registerBody({ machineName: AT_LIMIT_NAME })
      ).success
    ).toBe(true);
    expect(
      registerComputeTargetValidator.safeParse(
        registerBody({ machineName: OVER_LIMIT_NAME })
      ).success
    ).toBe(false);
  });

  it("REST register bounds the trimmed name, not the padded one", () => {
    expect(
      registerComputeTargetValidator.safeParse(
        registerBody({ machineName: `  ${AT_LIMIT_NAME}  ` })
      ).success
    ).toBe(true);
  });
});

describe("§5 array bounds", () => {
  it("supportedOperations bounds element length and array length on register", () => {
    expect(
      registerComputeTargetValidator.safeParse(
        registerBody({
          supportedOperations: ["o".repeat(SUPPORTED_OPERATION_MAX_LENGTH)],
        })
      ).success
    ).toBe(true);
    expect(
      registerComputeTargetValidator.safeParse(
        registerBody({
          supportedOperations: ["o".repeat(SUPPORTED_OPERATION_MAX_LENGTH + 1)],
        })
      ).success
    ).toBe(false);
    expect(
      registerComputeTargetValidator.safeParse(
        registerBody({
          supportedOperations: Array.from(
            { length: SUPPORTED_OPERATIONS_MAX_COUNT + 1 },
            () => "op"
          ),
        })
      ).success
    ).toBe(false);
  });

  it("allowedDirectories bounds element length and array length", () => {
    expect(
      registerComputeTargetValidator.safeParse(
        registerBody({
          allowedDirectories: [
            `/${"d".repeat(ALLOWED_DIRECTORY_MAX_LENGTH - 1)}`,
          ],
        })
      ).success
    ).toBe(true);
    expect(
      registerComputeTargetValidator.safeParse(
        registerBody({
          allowedDirectories: ["d".repeat(ALLOWED_DIRECTORY_MAX_LENGTH + 1)],
        })
      ).success
    ).toBe(false);
    expect(
      registerComputeTargetValidator.safeParse(
        registerBody({
          allowedDirectories: Array.from(
            { length: ALLOWED_DIRECTORIES_MAX_COUNT + 1 },
            () => "/tmp"
          ),
        })
      ).success
    ).toBe(false);
  });
});
