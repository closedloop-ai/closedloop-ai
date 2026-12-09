import { describe, expect, test } from "vitest";
import {
  buildConnectSrc,
  enforcesContentSecurityPolicy,
  shouldEnableContentSecurityPolicy,
} from "../content-security-policy";

const STAGE_PREVIEW_REQUEST =
  "https://api-stage-52hf33zy5.preview.stage.example/compute-targets/has-connected-agent";
const PROD_PREVIEW_REQUEST =
  "https://api-prod-gm12y2fpf.preview.stage.example/compute-targets/has-connected-agent";
const STAGE_API_URL = "https://api.stage.example";
const PROD_API_URL = "https://api.closedloop.ai";
const APP_PREVIEW_REQUEST =
  "https://app-stage-52hf33zy5.preview.stage.example/compute-targets/has-connected-agent";
const VERCEL_ALIAS_REQUEST =
  "https://api-stage-52hf33zy5.vercel.app/compute-targets/has-connected-agent";
const PROD_DOMAIN_PREVIEW_REQUEST =
  "https://api-prod-gm12y2fpf.preview.closedloop.ai/compute-targets/has-connected-agent";
const FOREIGN_PREVIEW_REQUEST =
  "https://api-stage-52hf33zy5.preview.example.com/compute-targets/has-connected-agent";
const STAGE_PREVIEW_HOST_SOURCE = "https://*.preview.stage.example";
const UNRELATED_REQUEST =
  "https://evil.example.com/compute-targets/has-connected-agent";
const SUFFIX_LOOKALIKE_REQUEST =
  "https://api-stage-52hf33zy5.preview.stage.example.evil.example.com/compute-targets/has-connected-agent";
const ELECTRON_HOSTNAMES = ["http://localhost:19432"];
const REALTIME_SOCKET_ORIGIN = "wss://realtime.closedloop.ai";
const REALTIME_SOCKET_HANDSHAKE =
  "wss://realtime.closedloop.ai/realtime/?EIO=4&transport=websocket";
const DOC_SYNC_SOCKET_ORIGIN = "wss://doc-sync.closedloop.test";
const DOC_SYNC_DOCUMENT_SOCKET =
  "wss://doc-sync.closedloop.test/org-1:artifact:PRD-1";

const WILDCARD_PREFIX = "*.";

function admitsOrigin(source: string, targetUrl: string): boolean {
  const target = new URL(targetUrl);
  const separator = source.indexOf("://");
  if (separator === -1) {
    return false;
  }
  if (`${source.slice(0, separator)}:` !== target.protocol) {
    return false;
  }

  const authority = source.slice(separator + "://".length).split("/")[0] ?? "";
  const portSeparator = authority.lastIndexOf(":");
  const host =
    portSeparator === -1 ? authority : authority.slice(0, portSeparator);
  const port = portSeparator === -1 ? "" : authority.slice(portSeparator + 1);
  if (port !== target.port) {
    return false;
  }

  if (host.startsWith(WILDCARD_PREFIX)) {
    const suffix = host.slice(WILDCARD_PREFIX.length - 1);
    return (
      target.hostname.endsWith(suffix) && target.hostname.length > suffix.length
    );
  }
  return target.hostname === host;
}

function connectSrcAdmits(sources: string[], targetUrl: string): boolean {
  return sources.some((source) => admitsOrigin(source, targetUrl));
}

const stageConnectSrc = () =>
  buildConnectSrc({
    apiUrl: STAGE_API_URL,
    environment: "stage",
    gaMeasurementId: undefined,
    electronHostnames: ELECTRON_HOSTNAMES,
  });

const prodConnectSrc = () =>
  buildConnectSrc({
    apiUrl: PROD_API_URL,
    environment: "prod",
    gaMeasurementId: undefined,
    electronHostnames: ELECTRON_HOSTNAMES,
  });

const stageInputsWithoutAllowance = () =>
  buildConnectSrc({
    apiUrl: STAGE_API_URL,
    environment: "prod",
    gaMeasurementId: undefined,
    electronHostnames: ELECTRON_HOSTNAMES,
  });

describe("connect-src admits per-deployment preview API origins (ISS-7218)", () => {
  test("stage admits the per-deployment preview API origin the client calls", () => {
    expect(connectSrcAdmits(stageConnectSrc(), STAGE_PREVIEW_REQUEST)).toBe(
      true
    );
  });

  test("stage still admits its own configured API origin", () => {
    expect(
      connectSrcAdmits(
        stageConnectSrc(),
        `${STAGE_API_URL}/compute-targets/has-connected-agent`
      )
    ).toBe(true);
  });

  test("stage stays constrained: unrelated and suffix-lookalike origins refused", () => {
    expect(connectSrcAdmits(stageConnectSrc(), UNRELATED_REQUEST)).toBe(false);
    expect(connectSrcAdmits(stageConnectSrc(), SUFFIX_LOOKALIKE_REQUEST)).toBe(
      false
    );
  });

  test("stage admits only the preview label, not the whole stage domain", () => {
    expect(
      connectSrcAdmits(
        stageConnectSrc(),
        "https://app.stage.example/compute-targets/has-connected-agent"
      )
    ).toBe(false);
    expect(
      connectSrcAdmits(
        stageConnectSrc(),
        "https://api-stage-52hf33zy5.notpreview.stage.example/compute-targets/has-connected-agent"
      )
    ).toBe(false);
  });

  test("a deployment classified stage but serving the production API gets no preview allowance", () => {
    const misclassifiedProd = buildConnectSrc({
      apiUrl: PROD_API_URL,
      environment: "stage",
      gaMeasurementId: undefined,
      electronHostnames: ELECTRON_HOSTNAMES,
    });
    expect(connectSrcAdmits(misclassifiedProd, STAGE_PREVIEW_REQUEST)).toBe(
      false
    );
    expect(
      connectSrcAdmits(
        misclassifiedProd,
        `${PROD_API_URL}/compute-targets/has-connected-agent`
      )
    ).toBe(true);
  });

  test("production admits its own API origin", () => {
    expect(
      connectSrcAdmits(
        prodConnectSrc(),
        `${PROD_API_URL}/compute-targets/has-connected-agent`
      )
    ).toBe(true);
  });

  test("production admits no preview alias — its connect-src is not widened", () => {
    expect(connectSrcAdmits(prodConnectSrc(), STAGE_PREVIEW_REQUEST)).toBe(
      false
    );
    expect(connectSrcAdmits(prodConnectSrc(), PROD_PREVIEW_REQUEST)).toBe(
      false
    );
    expect(connectSrcAdmits(prodConnectSrc(), UNRELATED_REQUEST)).toBe(false);
  });

  test("local and preview deployments get no preview allowance either", () => {
    for (const environment of ["local", "preview"] as const) {
      const sources = buildConnectSrc({
        apiUrl: STAGE_API_URL,
        environment,
        gaMeasurementId: undefined,
        electronHostnames: ELECTRON_HOSTNAMES,
      });
      expect(connectSrcAdmits(sources, STAGE_PREVIEW_REQUEST)).toBe(false);
    }
  });

  test("Google Analytics sources appear only for an ID GA would mount under", () => {
    const withGa = buildConnectSrc({
      apiUrl: PROD_API_URL,
      environment: "prod",
      gaMeasurementId: "G-TEST123",
      electronHostnames: [],
    });
    expect(
      connectSrcAdmits(withGa, "https://www.google-analytics.com/g/collect")
    ).toBe(true);
    expect(
      connectSrcAdmits(
        prodConnectSrc(),
        "https://www.google-analytics.com/g/collect"
      )
    ).toBe(false);
  });

  test("Electron gateway hostnames stay in the allowlist", () => {
    expect(
      connectSrcAdmits(prodConnectSrc(), "http://localhost:19432/me")
    ).toBe(true);
  });

  test("extraSources appear when provided and only then", () => {
    const withExtras = buildConnectSrc({
      apiUrl: PROD_API_URL,
      environment: "prod",
      gaMeasurementId: undefined,
      electronHostnames: [],
      extraSources: ["https://bucket.s3.us-east-1.amazonaws.com"],
    });
    expect(
      connectSrcAdmits(
        withExtras,
        "https://bucket.s3.us-east-1.amazonaws.com/object"
      )
    ).toBe(true);
    expect(
      connectSrcAdmits(
        prodConnectSrc(),
        "https://bucket.s3.us-east-1.amazonaws.com/object"
      )
    ).toBe(false);
  });

  test("the realtime socket origin appears when provided and only then", () => {
    const withRealtime = buildConnectSrc({
      apiUrl: PROD_API_URL,
      environment: "prod",
      gaMeasurementId: undefined,
      electronHostnames: [],
      realtimeUrl: `${REALTIME_SOCKET_ORIGIN}/realtime`,
    });
    expect(
      withRealtime.filter((source) => !prodConnectSrc().includes(source))
    ).toEqual([REALTIME_SOCKET_ORIGIN]);
    expect(connectSrcAdmits(withRealtime, REALTIME_SOCKET_HANDSHAKE)).toBe(
      true
    );
    expect(connectSrcAdmits(prodConnectSrc(), REALTIME_SOCKET_HANDSHAKE)).toBe(
      false
    );
    expect(
      connectSrcAdmits(withRealtime, "https://realtime.closedloop.ai/realtime/")
    ).toBe(false);
  });

  test("the doc-sync socket origin appears when provided and only then", () => {
    const withDocSync = buildConnectSrc({
      apiUrl: PROD_API_URL,
      environment: "prod",
      gaMeasurementId: undefined,
      electronHostnames: [],
      docSyncUrl: `${DOC_SYNC_SOCKET_ORIGIN}/`,
    });
    expect(
      withDocSync.filter((source) => !prodConnectSrc().includes(source))
    ).toEqual([DOC_SYNC_SOCKET_ORIGIN]);
    expect(connectSrcAdmits(withDocSync, DOC_SYNC_DOCUMENT_SOCKET)).toBe(true);
    expect(connectSrcAdmits(prodConnectSrc(), DOC_SYNC_DOCUMENT_SOCKET)).toBe(
      false
    );
  });
});

describe("the stage preview allowance's breadth is fenced (ISS-7218)", () => {
  test("the stage branch contributes exactly one source, the preview parent", () => {
    const baseline = stageInputsWithoutAllowance();
    const added = stageConnectSrc().filter(
      (source) => !baseline.includes(source)
    );

    expect(added).toEqual([STAGE_PREVIEW_HOST_SOURCE]);
  });

  test("accepted breadth: sibling preview hosts the app never derives are admitted", () => {
    expect(connectSrcAdmits(stageConnectSrc(), PROD_PREVIEW_REQUEST)).toBe(
      true
    );
    expect(connectSrcAdmits(stageConnectSrc(), APP_PREVIEW_REQUEST)).toBe(true);
  });

  test("no preview alias outside the stage preview parent is admitted", () => {
    for (const origin of [
      VERCEL_ALIAS_REQUEST,
      PROD_DOMAIN_PREVIEW_REQUEST,
      FOREIGN_PREVIEW_REQUEST,
    ]) {
      expect(connectSrcAdmits(stageConnectSrc(), origin)).toBe(false);
    }
  });
});

describe("shouldEnableContentSecurityPolicy", () => {
  test("enabled on a production deployment (real prod or stage)", () => {
    expect(shouldEnableContentSecurityPolicy("true", "production")).toBe(true);
  });

  test("enabled when VERCEL_ENV is unset (e.g. local with CSP on)", () => {
    expect(shouldEnableContentSecurityPolicy("true", undefined)).toBe(true);
  });

  test("disabled on a preview deployment even when CSP_ENABLED=true (FEA-1466)", () => {
    expect(shouldEnableContentSecurityPolicy("true", "preview")).toBe(false);
  });

  test("disabled when CSP_ENABLED is not 'true'", () => {
    expect(shouldEnableContentSecurityPolicy("false", "production")).toBe(
      false
    );
    expect(shouldEnableContentSecurityPolicy(undefined, "production")).toBe(
      false
    );
  });
});

const STAGE_API_URL_BARE_DOMAIN = "https://stage.example";
const STAGE_DOMAIN_LOOKALIKE_API_URL = "https://api.evilstage.example";
const STAGE_DOMAIN_SUFFIXED_API_URL = "https://api.stage.example.evil.example";
const PROD_APP_HOST = "app.closedloop.ai";
const PROD_ALIAS_APP_HOST = "app-prod-gm12y2fpf.preview.stage.example";
const STAGE_APP_HOST = "app.stage.example";
const STAGE_ALIAS_APP_HOST = "app-stage-52hf33zy5.preview.stage.example";

describe("enforcesContentSecurityPolicy (ISS-8437)", () => {
  test("stage enforces on its configured API subdomain", () => {
    expect(
      enforcesContentSecurityPolicy(STAGE_API_URL, "stage", STAGE_APP_HOST)
    ).toBe(true);
  });

  test("stage enforces on the bare stage domain too", () => {
    expect(
      enforcesContentSecurityPolicy(
        STAGE_API_URL_BARE_DOMAIN,
        "stage",
        STAGE_APP_HOST
      )
    ).toBe(true);
  });

  test("production enforces on its own label, whatever API origin it carries", () => {
    expect(
      enforcesContentSecurityPolicy(PROD_API_URL, "prod", PROD_APP_HOST)
    ).toBe(true);
    expect(
      enforcesContentSecurityPolicy(STAGE_API_URL, "prod", PROD_APP_HOST)
    ).toBe(true);
  });

  test("a prod API origin mislabelled stage still does not enforce", () => {
    expect(
      enforcesContentSecurityPolicy(PROD_API_URL, "stage", PROD_APP_HOST)
    ).toBe(false);
  });

  test("neither preview nor local enforces on the stage API origin", () => {
    expect(
      enforcesContentSecurityPolicy(STAGE_API_URL, "preview", STAGE_APP_HOST)
    ).toBe(false);
    expect(
      enforcesContentSecurityPolicy(STAGE_API_URL, "local", STAGE_APP_HOST)
    ).toBe(false);
  });

  test("a host that only resembles the stage domain does not enforce", () => {
    expect(
      enforcesContentSecurityPolicy(
        STAGE_DOMAIN_LOOKALIKE_API_URL,
        "stage",
        STAGE_APP_HOST
      )
    ).toBe(false);
    expect(
      enforcesContentSecurityPolicy(
        STAGE_DOMAIN_SUFFIXED_API_URL,
        "stage",
        STAGE_APP_HOST
      )
    ).toBe(false);
  });
});

describe("prod enforcement is fenced to the canonical host (PR #6312)", () => {
  test("the prod deployment alias reports rather than enforces", () => {
    expect(
      enforcesContentSecurityPolicy(PROD_API_URL, "prod", PROD_ALIAS_APP_HOST)
    ).toBe(false);
  });

  test("no prod host other than the canonical one enforces", () => {
    for (const host of ["", "app.closedloop.ai.evil.example", "localhost"]) {
      expect(enforcesContentSecurityPolicy(PROD_API_URL, "prod", host)).toBe(
        false
      );
    }
  });

  test("stage is NOT fenced — its alias still enforces", () => {
    expect(
      enforcesContentSecurityPolicy(
        STAGE_API_URL,
        "stage",
        STAGE_ALIAS_APP_HOST
      )
    ).toBe(true);
  });
});
