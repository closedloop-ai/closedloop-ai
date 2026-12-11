import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import { AuthErrorCode } from "@repo/api/src/types/auth-error";
import { BATCH_MUTATION_ENTITY_LIMIT } from "@repo/api/src/types/batch-mutation-limits";
import {
  BATCH_ITEM_APPLIED_STATUS,
  BatchItemAppliedOutcome,
  BatchItemFailureCode,
  batchItemApplied,
  batchItemFailed,
} from "@repo/api/src/types/batch-mutation-result";
import { BatchPriorityArtifactKind } from "@repo/api/src/types/batch-priority-kind";
import { Priority } from "@repo/api/src/types/common";
import { DocumentStatus } from "@repo/api/src/types/document";
import { ARTIFACT_PRIORITY_EDIT_SURFACE_VALUES } from "@repo/api/src/types/priority-contract";
import { describe, expect, it } from "vitest";
import {
  acceptedProperties,
  collectShippedV2Routes,
  enforcedArrayBound,
  enforcedVocabulary,
  type JsonSchema,
  type Operation,
  operationWithResolvedSchemas,
  reachableSchemaNames,
  reportedKeyCap,
  sharedAndUnionKeys,
} from "@/__tests__/support/unit/openapi-batch-item-results.test-helpers";
import {
  RouteAuthMode,
  routeAuth,
} from "@/__tests__/support/unit/openapi-v2-route-auth.test-helpers";
import { agentSessionBulkAssignBodySchema } from "@/app/agent-sessions/validators";
import { AgentSessionBulkAssignField } from "@/app/agent-sessions/write-contract";
import { batchFavoritesBodySchema } from "@/app/artifacts/favorites/batch/v2/route";
import { batchUpdateAssigneeValidator } from "@/app/documents/document-assignee-batch-validator";
import {
  batchDeleteValidator,
  batchMoveDocumentsValidator,
  batchUpdatePriorityValidator,
  batchUpdateStatusValidator,
} from "@/app/documents/validators";
import { batchEntityTagValidator } from "@/app/tags/validators";

const apiRoot = path.resolve(import.meta.dirname, "../..");
const repoRoot = path.resolve(apiRoot, "../..");
const openApiPath = path.join(
  repoRoot,
  "apps/web/content/docs/api-reference/openapi.json"
);

const SHARED_RESPONSE_REF = "#/components/schemas/BatchMutationResponse";
const APPLIED_BRANCH = "BatchItemApplied";
const FAILED_BRANCH = "BatchItemFailed";
const DEFAULT_SECURITY_SCHEME = "bearerAuth";
const SESSION_SECURITY_SCHEME = "sessionAuth";
const OPENAPI_3_1_VERSION = /^3\.1\./;

const PUBLISHED_SECURITY: Readonly<
  Record<RouteAuthMode, readonly unknown[] | undefined>
> = {
  [RouteAuthMode.Session]: [{ [SESSION_SECURITY_SCHEME]: [] }],
  [RouteAuthMode.ApiKeyOrSession]: [
    { [DEFAULT_SECURITY_SCHEME]: [] },
    { [SESSION_SECURITY_SCHEME]: [] },
  ],
  [RouteAuthMode.ApiKey]: undefined,
};

const SAMPLE_ITEM_ID = "01a0a687-9baf-76d0-94d9-9430885eb648";

const UNKNOWN_BODY_FIELD = "notAFieldAnyValidatorAccepts";

const spec = JSON.parse(readFileSync(openApiPath, "utf8")) as {
  openapi: string;
  security?: unknown[];
  paths: Record<string, Record<string, Operation>>;
  components: {
    schemas: Record<string, JsonSchema>;
    securitySchemes?: Record<string, unknown>;
  };
};

const SHIPPED_V2_ROUTES = collectShippedV2Routes(
  path.join(apiRoot, "app")
).sort();

const V2_OPERATIONS = [
  {
    route: "/documents/batch-update-status/v2",
    operationId: "batchUpdateDocumentStatusV2",
    schema: batchUpdateStatusValidator,
  },
  {
    route: "/documents/batch-update-priority/v2",
    operationId: "batchUpdateDocumentPriorityV2",
    schema: batchUpdatePriorityValidator,
  },
  {
    route: "/documents/batch-update-assignee/v2",
    operationId: "batchUpdateDocumentAssigneeV2",
    schema: batchUpdateAssigneeValidator,
  },
  {
    route: "/documents/batch-move/v2",
    operationId: "batchMoveDocumentsV2",
    schema: batchMoveDocumentsValidator,
  },
  {
    route: "/documents/batch-delete/v2",
    operationId: "batchDeleteDocumentsV2",
    schema: batchDeleteValidator,
  },
  {
    route: "/entity-tags/batch/v2",
    operationId: "batchApplyTagV2",
    schema: batchEntityTagValidator,
  },
  {
    route: "/entity-tags/batch-remove/v2",
    operationId: "batchRemoveTagV2",
    schema: batchEntityTagValidator,
  },
  {
    route: "/agent-sessions/bulk-assign/v2",
    operationId: "bulkAssignAgentSessionsV2",
    schema: agentSessionBulkAssignBodySchema,
  },
  {
    route: "/artifacts/favorites/batch/v2",
    operationId: "batchSetArtifactFavoritesV2",
    schema: batchFavoritesBodySchema,
  },
] as const;

function operation(route: string): Operation {
  const documented = spec.paths[route]?.post;
  if (!documented) {
    throw new Error(`openapi.json documents no POST ${route}`);
  }
  return documented;
}

function requestBody(route: string): { schema: JsonSchema; example?: unknown } {
  const content = operation(route).requestBody?.content["application/json"];
  if (!content) {
    throw new Error(`POST ${route} documents no JSON request body`);
  }
  return content;
}

function bodySchema(route: string): JsonSchema {
  return requestBody(route).schema;
}

const IDS_ARM = "documentIds";
const SELECTION_ARM = "selection";

function publishedExample(route: string): Record<string, unknown> {
  const example = requestBody(route).example;
  if (!example || typeof example !== "object") {
    throw new Error(`POST ${route} publishes no request-body example`);
  }
  return example as Record<string, unknown>;
}

function bodyBranches(route: string): JsonSchema[] {
  const schema = bodySchema(route);
  return schema.oneOf ?? [schema];
}

function documentedProperties(route: string): string[] {
  return [
    ...new Set(
      bodyBranches(route).flatMap((branch) =>
        Object.keys(branch.properties ?? {})
      )
    ),
  ].sort();
}

function documentedProperty(route: string, field: string): JsonSchema {
  const property = bodyBranches(route)
    .map((branch) => branch.properties?.[field])
    .find((candidate) => candidate !== undefined);
  if (!property) {
    throw new Error(`POST ${route} documents no \`${field}\` body field`);
  }
  return property;
}

const DOCUMENTED_VOCABULARIES = [
  {
    route: "/entity-tags/batch/v2",
    field: "entityType",
    accepted: enforcedVocabulary(batchEntityTagValidator, "entityType"),
  },
  {
    route: "/entity-tags/batch-remove/v2",
    field: "entityType",
    accepted: enforcedVocabulary(batchEntityTagValidator, "entityType"),
  },
  {
    route: "/agent-sessions/bulk-assign/v2",
    field: "field",
    accepted: Object.values(AgentSessionBulkAssignField),
  },
  {
    route: "/documents/batch-update-priority/v2",
    field: "kind",
    accepted: Object.values(BatchPriorityArtifactKind),
  },
] as const;

const PRIORITY_WRITABLE_SURFACES: ReadonlySet<string> = new Set(
  ARTIFACT_PRIORITY_EDIT_SURFACE_VALUES
);

const OPEN_VOCABULARIES = [
  {
    route: "/documents/batch-update-priority/v2",
    field: "surface",
    named: [
      ...ARTIFACT_PRIORITY_EDIT_SURFACE_VALUES,
      ...Object.values(ArtifactStatusEditSurface).filter(
        (surface) => !PRIORITY_WRITABLE_SURFACES.has(surface)
      ),
    ],
  },
] as const;

const GUARD_MAP_FIELDS = [
  {
    route: "/documents/batch-update-status/v2",
    field: "expectedStatusById",
    parseGuarding: (documentIds: string[], guardedIds: string[]) =>
      batchUpdateStatusValidator.safeParse({
        documentIds,
        status: DocumentStatus.Draft,
        expectedStatusById: Object.fromEntries(
          guardedIds.map((id) => [id, DocumentStatus.Draft])
        ),
      }),
  },
  {
    route: "/documents/batch-update-priority/v2",
    field: "expectedPriorityById",
    parseGuarding: (documentIds: string[], guardedIds: string[]) =>
      batchUpdatePriorityValidator.safeParse({
        documentIds,
        priority: Priority.Medium,
        expectedPriorityById: Object.fromEntries(
          guardedIds.map((id) => [id, null])
        ),
      }),
  },
] as const;

describe("published /v2 batch mutation operations (ISS-9464)", () => {
  it("documents every /v2 route this app ships, and no route it does not", () => {
    expect(
      Object.keys(spec.paths)
        .filter((route) => route.endsWith("/v2"))
        .sort(),
      "openapi.json no longer describes exactly the /v2 routes apps/api serves. A shipped route the spec omits is reachable by any write-scoped API key with no published contract."
    ).toEqual(SHIPPED_V2_ROUTES);
  });

  it("keeps this guard's table covering every shipped /v2 route", () => {
    expect(V2_OPERATIONS.map((entry) => entry.route).sort()).toEqual(
      SHIPPED_V2_ROUTES
    );
  });

  it.each(V2_OPERATIONS)(
    "answers $operationId with the shared per-item response schema",
    ({ route, operationId }) => {
      const documented = operation(route);

      expect(documented.operationId).toBe(operationId);
      expect(
        documented.responses?.["200"]?.content?.["application/json"]?.schema
          ?.properties?.data?.$ref,
        `POST ${route} must answer 200 with ${SHARED_RESPONSE_REF}; a per-operation response shape is what makes seven routes drift into seven contracts.`
      ).toBe(SHARED_RESPONSE_REF);
    }
  );

  it.each(V2_OPERATIONS)(
    "documents $operationId with exactly the body fields its validator accepts",
    ({ route, schema }) => {
      expect(
        documentedProperties(route),
        `The documented body for POST ${route} no longer matches its Zod schema. A client generated from the spec cannot send a field the spec omits.`
      ).toEqual(acceptedProperties(schema));
    }
  );

  it.each(V2_OPERATIONS)(
    "publishes a $operationId example its own validator accepts",
    ({ route, schema }) => {
      expect(
        schema.safeParse(publishedExample(route)).error?.issues,
        `POST ${route} publishes a request-body example its own validator refuses, so the first request a reader copies out of the docs is a 400.`
      ).toBeUndefined();
    }
  );

  it.each(V2_OPERATIONS)(
    "publishes $operationId's unknown-key behavior as its validator enforces it",
    ({ route, schema }) => {
      expect(
        acceptedProperties(schema),
        `\`${UNKNOWN_BODY_FIELD}\` became a real field of POST ${route}, so this case no longer probes an unknown key.`
      ).not.toContain(UNKNOWN_BODY_FIELD);

      const refuses = !schema.safeParse({
        ...publishedExample(route),
        [UNKNOWN_BODY_FIELD]: true,
      }).success;

      expect(
        bodyBranches(route).every(
          (branch) => branch.additionalProperties === false
        ),
        `POST ${route} publishes \`additionalProperties\` that disagrees with its validator: the validator ${refuses ? "REFUSES" : "accepts"} a body carrying an unknown key. A strict route that does not publish \`additionalProperties: false\` on EVERY branch lets a generated client build a body it answers 400 for; a permissive one that does publish it refuses a request the route would have taken.`
      ).toBe(refuses);
    }
  );

  it.each(V2_OPERATIONS)(
    "publishes $operationId's arm choice as branches, not as prose",
    ({ route, schema }) => {
      if (!acceptedProperties(schema).includes(SELECTION_ARM)) {
        expect(
          bodySchema(route).oneOf,
          `POST ${route} accepts no \`${SELECTION_ARM}\`, so it has no arm choice to branch on.`
        ).toBeUndefined();
        return;
      }

      const branches = bodyBranches(route);
      expect(
        branches.length,
        `POST ${route} publishes its \`${IDS_ARM}\`/\`${SELECTION_ARM}\` choice flat. \`apps/web/AGENTS.md\` requires discriminated branches where the runtime validates a field PAIR: flat, a generated client compiles a body naming both arms, and one naming neither, and the route answers 400 for each.`
      ).toBe(2);

      for (const arm of [IDS_ARM, SELECTION_ARM]) {
        expect(
          branches.filter((branch) => branch.required?.includes(arm)).length,
          `POST ${route} publishes no single branch REQUIRING \`${arm}\`, so the spec still admits a body that omits it.`
        ).toBe(1);
      }
      for (const branch of branches) {
        expect(
          [IDS_ARM, SELECTION_ARM].filter(
            (arm) => arm in (branch.properties ?? {})
          ),
          `A branch of POST ${route} offers both arms, which is the flat shape again inside a \`oneOf\`.`
        ).toHaveLength(1);
      }

      const example = publishedExample(route);
      const selectionBranch = branches.find(
        (branch) => SELECTION_ARM in (branch.properties ?? {})
      );
      const selectionFields = Object.keys(selectionBranch?.properties ?? {});
      const selectionBody: Record<string, unknown> = {
        [SELECTION_ARM]: { query: {} },
      };
      for (const field of selectionFields) {
        if (field !== SELECTION_ARM && field in example) {
          selectionBody[field] = example[field];
        }
      }

      expect(
        schema.safeParse(selectionBody).error?.issues,
        `POST ${route}'s selection branch describes a body its own validator refuses, so a client generated from it cannot drive the arm at all.`
      ).toBeUndefined();

      const idsBranch = branches.find(
        (branch) => IDS_ARM in (branch.properties ?? {})
      );
      const withheld = Object.keys(idsBranch?.properties ?? {}).filter(
        (field) => field !== IDS_ARM && !selectionFields.includes(field)
      );
      for (const field of withheld) {
        expect(
          schema.safeParse({ ...selectionBody, [field]: example[field] })
            .success,
          `POST ${route} withholds \`${field}\` from its selection branch, but the validator ACCEPTS it there — the spec refuses a request the route would have taken.`
        ).toBe(false);
      }
    }
  );

  it.each(V2_OPERATIONS)(
    "bounds $operationId's documented arrays exactly where its validator does",
    ({ route, schema }) => {
      const documented = bodyBranches(route).flatMap((branch) =>
        Object.entries(branch.properties ?? {})
      );
      const arrays = documented.filter(
        ([, property]) => property.type === "array"
      );

      expect(
        arrays.map(([field]) => field),
        `POST ${route} documents no array field, so the cap it enforces on the id set is unpublished.`
      ).not.toEqual([]);
      for (const [field, property] of arrays) {
        const enforced = enforcedArrayBound(schema, field);

        expect(
          property.minItems,
          `POST ${route} publishes a \`${field}\` floor its validator does not enforce.`
        ).toBe(enforced.minItems);
        expect(
          property.maxItems,
          `POST ${route} publishes a \`${field}\` cap its validator does not enforce. Moving the constant without moving this number leaves generated clients building a batch the route refuses whole.`
        ).toBe(enforced.maxItems);
      }
    }
  );

  it.each(DOCUMENTED_VOCABULARIES)(
    "pins POST $route's $field vocabulary to the code that enforces it",
    ({ route, field, accepted }) => {
      expect(
        documentedProperty(route, field).enum?.slice().sort(),
        `POST ${route} publishes a \`${field}\` vocabulary the code that enforces it no longer agrees with.`
      ).toEqual(accepted.slice().sort());
    }
  );

  it("advertises bulk as the canonical batch-status surface while tolerating unknown version-skew input", () => {
    const route = "/documents/batch-update-status/v2";
    expect(documentedProperty(route, "surface").enum).toEqual([
      ArtifactStatusEditSurface.Bulk,
    ]);

    const parsed = batchUpdateStatusValidator.safeParse({
      ...publishedExample(route),
      surface: "future_surface",
    });
    expect(parsed.success).toBe(true);
    if (!parsed.success) {
      throw parsed.error;
    }
    expect(parsed.data.surface).toBeUndefined();
  });

  it.each(OPEN_VOCABULARIES)(
    "leaves POST $route's $field open, as the route does",
    ({ route, field, named }) => {
      const documented = documentedProperty(route, field);

      expect(
        documented.enum,
        `POST ${route} closes \`${field}\` to an enum, but its validator accepts a value outside that set. A generated client enforces the enum on the way out, so the request never reaches the server that would have taken it.`
      ).toBeUndefined();
      expect(documented.type).toBe("string");
      for (const value of named) {
        expect(
          documented.description,
          `POST ${route} leaves \`${field}\` open without naming \`${value}\`, so nothing published says what that value does. An open vocabulary documents its members in prose or it documents them nowhere.`
        ).toEqual(expect.stringContaining(value));
      }
    }
  );

  it.each(GUARD_MAP_FIELDS)(
    "enforces POST $route's documented $field key cap in the validator behind it",
    ({ route, field, parseGuarding }) => {
      const publishedCap = documentedProperty(route, field).maxProperties;

      expect(
        publishedCap,
        `POST ${route} publishes no \`${field}\` key cap, or one the shared batch limit does not agree with. A guard map over the cap is a whole-request 400, not a per-item failure.`
      ).toBe(BATCH_MUTATION_ENTITY_LIMIT);

      const guardedIds = Array.from(
        { length: BATCH_MUTATION_ENTITY_LIMIT },
        () => randomUUID()
      );

      expect(
        parseGuarding(guardedIds, guardedIds).success,
        `the \`${field}\` validator refuses a map AT the cap POST ${route} publishes, so the published cap is one key too high.`
      ).toBe(true);
      expect(
        reportedKeyCap(
          parseGuarding(guardedIds, [...guardedIds, randomUUID()]),
          field
        ),
        `the \`${field}\` validator reports no cap of its own for a map one key PAST the one POST ${route} publishes, so nothing behind that operation enforces the \`maxProperties\` it carries.`
      ).toBe(publishedCap);
    }
  );

  it("defines both credentials the /v2 operations name", () => {
    expect(
      spec.security,
      `openapi.json no longer defaults every operation to \`${DEFAULT_SECURITY_SCHEME}\`, so the operations that override nothing publish no credential at all.`
    ).toEqual([{ [DEFAULT_SECURITY_SCHEME]: [] }]);
    expect(
      spec.components.securitySchemes?.[DEFAULT_SECURITY_SCHEME],
      `the document default names \`${DEFAULT_SECURITY_SCHEME}\`, which \`components.securitySchemes\` does not define as a bearer scheme.`
    ).toMatchObject({ scheme: "bearer", type: "http" });
    expect(
      spec.components.securitySchemes?.[SESSION_SECURITY_SCHEME],
      `the session-authenticated /v2 operation names \`${SESSION_SECURITY_SCHEME}\`, which \`components.securitySchemes\` does not define. An operation pointing at an undefined scheme is as good as unauthenticated to a generator.`
    ).toMatchObject({ scheme: "bearer", type: "http" });
  });

  it.each(V2_OPERATIONS)(
    "publishes $operationId's credential and 403 as its route's own wrapper",
    ({ route }) => {
      const documented = operation(route);
      const auth = routeAuth(apiRoot, route);
      const forbidden = documented.responses?.["403"]?.description;

      expect(
        Object.keys(documented.responses ?? {}),
        `POST ${route} documents no 401, which its wrapper answers for an absent or unusable credential.`
      ).toContain("401");
      expect(
        documented.security,
        `POST ${route} publishes an EMPTY \`security\`, which clears the document-level requirement and means "no credential at all" — not "a different credential". Name the scheme this route actually takes.`
      ).not.toEqual([]);

      expect(
        documented.security,
        `POST ${route} runs the ${auth.mode} wrapper and publishes a credential set that does not match it. \`withAnyAuth\` takes an API key OR a session, which is two alternatives rather than one; publishing only the API key makes a session client read as unsupported.`
      ).toEqual(PUBLISHED_SECURITY[auth.mode]);

      if (auth.mode !== RouteAuthMode.Session) {
        for (const scope of auth.requiredScopes) {
          expect(
            forbidden,
            `POST ${route} requires the \`${scope}\` API-key scope, and its 403 is where a client learns that. \`withApiKeyAuth\` answers this one for a verified key that lacks a scope, so the scope is what it has to name.`
          ).toEqual(expect.stringContaining(`\`${scope}\``));
        }
      }
      if (auth.mode !== RouteAuthMode.ApiKey) {
        expect(
          forbidden,
          `POST ${route} is reachable with a session, and \`withAuth\` answers 403 with \`code\` \`${AuthErrorCode.OrgForbidden}\` when the request names an organization the caller is not a member of. Leaving it out publishes a contract that omits a response the route really sends.`
        ).toEqual(expect.stringContaining(AuthErrorCode.OrgForbidden));
      }
    }
  );

  it("spells a nullable v2 field as a null branch, not the 3.0 keyword", () => {
    expect(
      spec.openapi,
      "this guard's premise is a 3.1 document; on 3.0 `nullable` would be the correct spelling."
    ).toMatch(OPENAPI_3_1_VERSION);
    for (const { route } of V2_OPERATIONS) {
      expect(
        operationWithResolvedSchemas(operation(route), spec.components.schemas),
        `POST ${route}, or a component schema it reaches, marks a field with \`nullable\`, which this document's version ignores. Use an \`anyOf\` carrying a \`{"type": "null"}\` branch.`
      ).not.toContain('"nullable"');
    }
  });

  it("splits the per-item result into the two shapes the wire produces", () => {
    const applied = batchItemApplied(SAMPLE_ITEM_ID);
    const failures = Object.values(BatchItemFailureCode).flatMap((code) => [
      batchItemFailed(SAMPLE_ITEM_ID, code),
      batchItemFailed(SAMPLE_ITEM_ID, code, {}),
    ]);
    const failed = sharedAndUnionKeys(failures);

    expect(
      spec.components.schemas.BatchItemResult?.oneOf,
      "`BatchItemResult` is not a choice between the applied and failed shapes, so one of them is being published with the other's fields optional."
    ).toEqual([
      { $ref: `#/components/schemas/${APPLIED_BRANCH}` },
      { $ref: `#/components/schemas/${FAILED_BRANCH}` },
    ]);
    expect(
      spec.components.schemas[APPLIED_BRANCH]?.properties?.status?.const,
      `the applied branch does not pin \`status\` to ${BATCH_ITEM_APPLIED_STATUS}, which is what makes the two branches disjoint — without it a failure matches both and \`oneOf\` is unsatisfiable.`
    ).toBe(BATCH_ITEM_APPLIED_STATUS);
    expect(
      spec.components.schemas[APPLIED_BRANCH]?.required?.slice().sort(),
      "the applied branch's required fields no longer match what `batchItemApplied` actually returns."
    ).toEqual(Object.keys(applied).sort());
    expect(
      spec.components.schemas[FAILED_BRANCH]?.required?.slice().sort(),
      "the failed branch publishes as optional a field `batchItemFailed` sets on every code, or requires one it does not always set. A client then null-checks diagnostics that are always there, or trusts one that is not."
    ).toEqual(failed.shared);
    expect(
      Object.keys(
        spec.components.schemas[FAILED_BRANCH]?.properties ?? {}
      ).sort(),
      "the failed branch's fields no longer match the union of what `batchItemFailed` emits across every code."
    ).toEqual(failed.union);
    expect(
      spec.components.schemas[FAILED_BRANCH]?.properties?.status?.not?.const,
      `a failure never carries ${BATCH_ITEM_APPLIED_STATUS}, and the failed branch has to say so or it overlaps the applied one.`
    ).toBe(BATCH_ITEM_APPLIED_STATUS);
  });

  it("publishes the failure code as the open vocabulary the wire keeps it", () => {
    const documented = spec.components.schemas[FAILED_BRANCH]?.properties?.code;

    expect(documented?.type).toBe("string");
    expect(
      documented?.enum,
      `\`${FAILED_BRANCH}.code\` is published as a closed enum, but \`batchItemFailedSchema\` accepts a code this build has never seen so a newer server does not invalidate an older client's whole response. A client generated from this enum refuses the next code before that fallback can run.`
    ).toBeUndefined();
    for (const code of Object.values(BatchItemFailureCode)) {
      expect(
        documented?.description,
        `\`${code}\` is a code this build emits and the published \`code\` description does not name it. With the enum gone, that prose is the only published inventory of the codes a client will actually see.`
      ).toEqual(expect.stringContaining(code));
    }
  });

  it("publishes batch tag removal's applied outcomes as the closed wire vocabulary", () => {
    expect(
      spec.components.schemas[APPLIED_BRANCH]?.properties?.outcome?.enum
        ?.slice()
        .sort()
    ).toEqual(Object.values(BatchItemAppliedOutcome).sort());
  });

  it("publishes the removed Sessions project id as an optional UUID", () => {
    const applied = spec.components.schemas[APPLIED_BRANCH];

    expect(applied?.properties?.priorProjectId).toMatchObject({
      type: "string",
      format: "uuid",
    });
    expect(applied?.required).toEqual(["id", "status"]);
  });

  it("resolves every schema the v2 operations reference", () => {
    for (const { route } of V2_OPERATIONS) {
      const names = reachableSchemaNames(
        operation(route),
        spec.components.schemas
      );

      expect(names, `POST ${route} references no component schema`).not.toEqual(
        []
      );
      for (const name of names) {
        expect(
          spec.components.schemas[name],
          `#/components/schemas/${name} is referenced by POST ${route} but not defined`
        ).toBeDefined();
      }
    }
  });
});
