import assert from "node:assert/strict";
import type { ObjectLiteralExpression } from "typescript6";
import { test } from "vitest";
import {
  calleeArgument,
  desktopServicesSource,
  initializerCall,
  propertyInitializer,
  propertyInitializerText,
} from "./desktop-services-ast-helpers.js";

const PUBLISH_CALLEE = "setDesktopClientAttributionResolver";
const OTEL_RUNTIME_CALLEE = "createDesktopOtelRuntime";
const INSTALLATION_ID_ACCESSOR = "getNodeUuidForTelemetry";
const BARE_IDENTIFIER_PATTERN = /^[A-Za-z_$][\w$]*$/;
const RESOLVER_ARROW_PATTERN =
  /setDesktopClientAttributionResolver\(\s*\(\)\s*=>/;

test("the composition root publishes a DEFERRED attribution resolver", () => {
  assert.match(desktopServicesSource().getFullText(), RESOLVER_ARROW_PATTERN);
});

test("the composition root publishes the Desktop client attribution", () => {
  const published = publishedAttributionArgument();

  assert.ok(published, `${PUBLISH_CALLEE} is never called`);
  const installationId = propertyInitializer(published, "installationId");
  assert.ok(
    installationId,
    "the published attribution names no installation id"
  );
  assert.equal(
    initializerCall(installationId)?.callee,
    INSTALLATION_ID_ACCESSOR,
    "the published installation id is not the telemetry node uuid"
  );
});

test("the published client version is the same binding the OTel resource uses", () => {
  const published = publishedAttributionArgument();
  const otelRuntime = calleeArgument(OTEL_RUNTIME_CALLEE);

  assert.ok(published && otelRuntime);
  const publishedVersion = propertyInitializerText(published, "clientVersion");
  const resourceVersion = propertyInitializerText(otelRuntime, "appVersion");

  assert.ok(
    publishedVersion,
    "the published attribution names no client version"
  );
  assert.equal(
    publishedVersion,
    resourceVersion,
    "the attested client version and the OTel `service.version` come from different expressions, so they can drift"
  );
  assert.match(publishedVersion, BARE_IDENTIFIER_PATTERN);
});

function publishedAttributionArgument(): ObjectLiteralExpression | undefined {
  return calleeArgument(PUBLISH_CALLEE);
}
