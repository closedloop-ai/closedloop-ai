import { describe, expect, it } from "vitest";
import {
  POSTGRES_MAX_ACCEPTED_BIND_PARAMETERS,
  POSTGRES_MAX_ACCEPTED_VERBATIM_BIND_PARAMETERS,
  POSTGRES_MAX_BIND_PARAMETERS,
  POSTGRES_MAX_VERBATIM_BIND_PARAMETERS,
} from "@/lib/postgres-bind-parameters";
import {
  ACTIVITY_SEGMENT_BIND_PARAMETERS_PER_ROW,
  ACTIVITY_SEGMENT_FIXED_BIND_PARAMETERS,
} from "./activity-segment-persistence";
import {
  bindParameterChunkSize,
  PRISMA_IMPLICIT_BIND_PARAMETERS,
  updateManyBindParameterChunkSize,
} from "./write-chunking";

const WIDE_ROW_BIND_PARAMETERS = POSTGRES_MAX_BIND_PARAMETERS * 2;

function statementBindParameters(
  chunkSize: number,
  bindParametersPerRow: number,
  fixedBindParameters: number
): number {
  return (
    chunkSize * bindParametersPerRow +
    fixedBindParameters +
    PRISMA_IMPLICIT_BIND_PARAMETERS
  );
}

const ADVERSARIAL_ROW_WIDTHS = [1, 2, 3, 7, 11, 13, 64] as const;
const ADVERSARIAL_FIXED_BINDS = [0, 1, 2, 6, 767] as const;

const MEASURED_IMPLICIT_BIND_PARAMETERS = {
  deleteMany: 0,
  findMany: 1,
  findManyWithTake: 2,
  updateMany: 3,
} as const;

type PrismaStatementKind = keyof typeof MEASURED_IMPLICIT_BIND_PARAMETERS;

function measuredStatementBindParameters(
  kind: PrismaStatementKind,
  chunkSize: number,
  bindParametersPerRow: number,
  fixedBindParameters: number
): number {
  return (
    chunkSize * bindParametersPerRow +
    fixedBindParameters +
    MEASURED_IMPLICIT_BIND_PARAMETERS[kind]
  );
}

describe("bindParameterChunkSize (ISS-8185)", () => {
  it("keeps every (row width, fixed bind) pair's whole statement inside what the driver accepts", () => {
    for (const bindParametersPerRow of ADVERSARIAL_ROW_WIDTHS) {
      for (const fixedBindParameters of ADVERSARIAL_FIXED_BINDS) {
        const chunkSize = bindParameterChunkSize(
          bindParametersPerRow,
          fixedBindParameters
        );

        expect({
          bindParametersPerRow,
          fixedBindParameters,
          fits:
            statementBindParameters(
              chunkSize,
              bindParametersPerRow,
              fixedBindParameters
            ) <= POSTGRES_MAX_ACCEPTED_BIND_PARAMETERS,
        }).toEqual({ bindParametersPerRow, fixedBindParameters, fits: true });
      }
    }
  });

  it("reserves the statement's fixed binds rather than sizing against the bare ceiling", () => {
    const fixedBindParameters = 2;

    const chunkSize = bindParameterChunkSize(1, fixedBindParameters);

    expect(chunkSize).toBeLessThan(
      POSTGRES_MAX_BIND_PARAMETERS - fixedBindParameters
    );
    expect(
      statementBindParameters(chunkSize, 1, fixedBindParameters)
    ).toBeLessThanOrEqual(POSTGRES_MAX_ACCEPTED_BIND_PARAMETERS);
  });

  it("hands the kind its reserve is sized for the largest slice that fits, and the kinds that bind less a deliberately shorter one", () => {
    for (const bindParametersPerRow of ADVERSARIAL_ROW_WIDTHS) {
      const fixedBindParameters = 1;
      const chunkSize = bindParameterChunkSize(
        bindParametersPerRow,
        fixedBindParameters
      );

      expect(
        measuredStatementBindParameters(
          "findManyWithTake",
          chunkSize + 1,
          bindParametersPerRow,
          fixedBindParameters
        )
      ).toBeGreaterThan(POSTGRES_MAX_ACCEPTED_BIND_PARAMETERS);

      expect(
        measuredStatementBindParameters(
          "deleteMany",
          chunkSize,
          bindParametersPerRow,
          fixedBindParameters
        )
      ).toBeLessThan(POSTGRES_MAX_ACCEPTED_BIND_PARAMETERS);
    }
  });

  it("sizes an updateMany slice to the largest one its statement kind accepts", () => {
    const fixedBindParameters = 2;
    const chunkSize = updateManyBindParameterChunkSize(1, fixedBindParameters);

    expect(
      measuredStatementBindParameters(
        "updateMany",
        chunkSize,
        1,
        fixedBindParameters
      )
    ).toBeLessThanOrEqual(POSTGRES_MAX_ACCEPTED_BIND_PARAMETERS);
    expect(
      measuredStatementBindParameters(
        "updateMany",
        chunkSize + 1,
        1,
        fixedBindParameters
      )
    ).toBeGreaterThan(POSTGRES_MAX_ACCEPTED_BIND_PARAMETERS);
  });

  it("sizes the activity-segment insert under the count the driver accepts", () => {
    const chunkSize = bindParameterChunkSize(
      ACTIVITY_SEGMENT_BIND_PARAMETERS_PER_ROW,
      ACTIVITY_SEGMENT_FIXED_BIND_PARAMETERS
    );

    expect(
      statementBindParameters(
        chunkSize,
        ACTIVITY_SEGMENT_BIND_PARAMETERS_PER_ROW,
        ACTIVITY_SEGMENT_FIXED_BIND_PARAMETERS
      )
    ).toBeLessThanOrEqual(POSTGRES_MAX_ACCEPTED_BIND_PARAMETERS);
  });

  it("keeps the refused count and the accepted count one apart", () => {
    expect(POSTGRES_MAX_ACCEPTED_BIND_PARAMETERS).toBe(
      POSTGRES_MAX_BIND_PARAMETERS - 1
    );
  });

  it("gives the verbatim pair the same bound semantics as the built pair (ISS-8239)", () => {
    expect(POSTGRES_MAX_VERBATIM_BIND_PARAMETERS).toBe(65_536);
    expect(POSTGRES_MAX_ACCEPTED_VERBATIM_BIND_PARAMETERS).toBe(
      POSTGRES_MAX_VERBATIM_BIND_PARAMETERS - 1
    );
    expect(POSTGRES_MAX_VERBATIM_BIND_PARAMETERS).toBeGreaterThan(
      POSTGRES_MAX_BIND_PARAMETERS
    );
  });

  it("floors at one row so a pathologically wide row still makes progress", () => {
    expect(bindParameterChunkSize(WIDE_ROW_BIND_PARAMETERS, 0)).toBe(1);
  });
});
