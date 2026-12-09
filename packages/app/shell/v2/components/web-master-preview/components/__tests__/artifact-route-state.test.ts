// @vitest-environment jsdom
import {
  artifactDetailPath,
  buildArtifactRouteHref,
  clearArtifactRouteState,
  readArtifactRouteState,
  writeArtifactRouteState,
} from "@repo/app/shell/v2/components/web-master-preview/components/artifact-route-state";
import { afterEach, describe, expect, it, vi } from "vitest";

const BASE = "/issues";

afterEach(() => {
  vi.restoreAllMocks();
  window.history.replaceState({}, "", "/");
});

describe("readArtifactRouteState", () => {
  it("returns defaults for an empty search", () => {
    expect(readArtifactRouteState("", { pathname: "/x" })).toEqual({
      artifactId: null,
      createOpen: false,
      tab: null,
      commentsOpen: false,
      commentId: null,
      traceRow: null,
      version: null,
    });
  });

  it("reads every query param", () => {
    const state = readArtifactRouteState(
      "?artifact=a1&create=open&tab=details&comments=open&comment=c1&traceRow=3&version=v2"
    );
    expect(state).toEqual({
      artifactId: "a1",
      createOpen: true,
      tab: "details",
      commentsOpen: true,
      commentId: "c1",
      traceRow: 3,
      version: "v2",
    });
  });

  it("only treats the literal value open as open", () => {
    const state = readArtifactRouteState("?create=yes&comments=true");
    expect(state.createOpen).toBe(false);
    expect(state.commentsOpen).toBe(false);
  });

  it("accepts each detail tab and rejects unknown or inherited names", () => {
    for (const tab of ["artifact", "details", "sessions", "activity"]) {
      expect(readArtifactRouteState(`?tab=${tab}`).tab).toBe(tab);
    }
    expect(readArtifactRouteState("?tab=nope").tab).toBeNull();
    expect(readArtifactRouteState("?tab=toString").tab).toBeNull();
  });

  it("validates traceRow as a non-negative integer", () => {
    expect(readArtifactRouteState("?traceRow=0").traceRow).toBe(0);
    expect(readArtifactRouteState("?traceRow=-1").traceRow).toBeNull();
    expect(readArtifactRouteState("?traceRow=1.5").traceRow).toBeNull();
    expect(readArtifactRouteState("?traceRow=abc").traceRow).toBeNull();
  });

  it("reads an empty traceRow as 0", () => {
    expect(readArtifactRouteState("?traceRow=").traceRow).toBe(0);
  });

  it("prefers the artifact param over the path", () => {
    const state = readArtifactRouteState("?artifact=q", {
      basePath: BASE,
      pathname: "/issues/p",
    });
    expect(state.artifactId).toBe("q");
  });

  it("reads the id from the path under the base path", () => {
    const read = (pathname: string, basePath?: string) =>
      readArtifactRouteState("", { basePath, pathname }).artifactId;
    expect(read("/issues/abc", BASE)).toBe("abc");
    expect(read("/issues/abc", "/issues///")).toBe("abc");
    expect(read("/issues/a%20b", BASE)).toBe("a b");
    expect(read("/issues/%E0%A4%A", BASE)).toBe("%E0%A4%A");
    expect(read("/issues/abc")).toBeNull();
    expect(read("/other/abc", BASE)).toBeNull();
    expect(read("/issues", BASE)).toBeNull();
    expect(read("/issues/", BASE)).toBeNull();
    expect(read("/issues/a/b", BASE)).toBeNull();
    expect(read("/abc", "/")).toBeNull();
    expect(read("//abc", "/")).toBe("abc");
  });

  it("defaults search and pathname from globalThis.location", () => {
    window.history.replaceState({}, "", "/issues/zz?tab=sessions");
    expect(readArtifactRouteState(undefined, { basePath: BASE })).toMatchObject(
      {
        artifactId: "zz",
        tab: "sessions",
      }
    );
  });
});

describe("writeArtifactRouteState", () => {
  it("writes artifact as a query param without a basePath", () => {
    window.history.replaceState({}, "", "/p?keep=1");
    writeArtifactRouteState({
      artifactId: "a1",
      createOpen: true,
      tab: "details",
      commentsOpen: true,
      commentId: "c",
      traceRow: 0,
      version: "v",
    });
    expect(window.location.pathname + window.location.search).toBe(
      "/p?keep=1&artifact=a1&create=open&tab=details&comments=open&comment=c&traceRow=0&version=v"
    );
  });

  it("leaves untouched keys alone and clears null or empty ones", () => {
    window.history.replaceState(
      {},
      "",
      "/p?artifact=a&create=open&comments=open&tab=details&comment=c&traceRow=2&version=v"
    );
    writeArtifactRouteState({ createOpen: false, commentsOpen: false });
    expect(window.location.search).toBe(
      "?artifact=a&tab=details&comment=c&traceRow=2&version=v"
    );
    writeArtifactRouteState({
      tab: null,
      commentId: "",
      traceRow: null,
      version: null,
      artifactId: null,
    });
    expect(window.location.search).toBe("");
  });

  it("moves identity into the path when basePath is given", () => {
    window.history.replaceState(
      {},
      "",
      "/issues?artifact=old&project=p&source=s&x=1"
    );
    writeArtifactRouteState({ artifactId: "a b" }, "replace", {
      basePath: "/issues/",
    });
    expect(window.location.pathname).toBe("/issues/a%20b");
    expect(window.location.search).toBe("?project=p&source=s&x=1");
  });

  it("uses routeKey for the path when given", () => {
    writeArtifactRouteState({ artifactId: "id" }, "replace", {
      basePath: BASE,
      routeKey: "slug",
    });
    expect(window.location.pathname).toBe("/issues/slug");
  });

  it("returns to the base path and drops project/source when artifactId is null", () => {
    window.history.replaceState({}, "", "/issues/a?project=p&source=s&x=1");
    writeArtifactRouteState({ artifactId: null }, "replace", {
      basePath: "/issues/",
    });
    expect(window.location.pathname).toBe("/issues");
    expect(window.location.search).toBe("?x=1");
  });

  it("falls back to the query param when artifactId is undefined with a basePath", () => {
    window.history.replaceState({}, "", "/issues/a?artifact=z");
    writeArtifactRouteState({ tab: "activity" }, "replace", { basePath: BASE });
    expect(window.location.pathname).toBe("/issues/a");
    expect(window.location.search).toBe("?artifact=z&tab=activity");
  });

  it("uses replaceState by default and pushState on push", () => {
    const replace = vi.spyOn(window.history, "replaceState");
    const push = vi.spyOn(window.history, "pushState");
    writeArtifactRouteState({ tab: "details" });
    expect(replace).toHaveBeenCalledTimes(1);
    expect(push).not.toHaveBeenCalled();
    writeArtifactRouteState({ tab: "details" }, "push");
    expect(push).toHaveBeenCalledTimes(1);
    expect(replace).toHaveBeenCalledTimes(1);
  });

  it("preserves the hash", () => {
    window.history.replaceState({}, "", "/p#h");
    writeArtifactRouteState({ tab: "details" });
    expect(window.location.hash).toBe("#h");
  });
});

describe("clearArtifactRouteState", () => {
  it("clears all state and pushes by default", () => {
    window.history.replaceState(
      {},
      "",
      "/issues/a?tab=details&comments=open&comment=c&traceRow=1&version=v&create=open"
    );
    const push = vi.spyOn(window.history, "pushState");
    clearArtifactRouteState("push", { basePath: BASE });
    expect(push).toHaveBeenCalledTimes(1);
    expect(window.location.pathname).toBe("/issues");
    expect(window.location.search).toBe("");
  });

  it("clears query-param identity without a basePath and honors replace", () => {
    window.history.replaceState({}, "", "/p?artifact=a&tab=details");
    const replace = vi.spyOn(window.history, "replaceState");
    clearArtifactRouteState("replace");
    expect(replace).toHaveBeenCalledTimes(1);
    expect(window.location.search).toBe("");
  });

  it("defaults to push", () => {
    const push = vi.spyOn(window.history, "pushState");
    clearArtifactRouteState();
    expect(push).toHaveBeenCalledTimes(1);
  });
});

describe("buildArtifactRouteHref", () => {
  it("builds a path and strips transient params", () => {
    const href = buildArtifactRouteHref({
      artifactId: "a",
      basePath: BASE,
      currentHref:
        "http://h/issues?artifact=x&create=open&project=p&source=s&comments=open&comment=c&traceRow=1&version=v&keep=1#frag",
      routeKey: "key 1",
      tab: "details",
    });
    expect(href).toBe("/issues/key%201?keep=1&tab=details#frag");
  });

  it("falls back to artifactId when routeKey is empty", () => {
    const href = buildArtifactRouteHref({
      artifactId: "a/b",
      basePath: "/issues//",
      currentHref: "http://h/",
      routeKey: "",
      tab: "activity",
    });
    expect(href).toBe("/issues/a%2Fb?tab=activity");
  });

  it("uses globalThis.location.href by default", () => {
    window.history.replaceState({}, "", "/anything?z=1");
    expect(
      buildArtifactRouteHref({
        artifactId: "a",
        basePath: BASE,
        routeKey: "r",
        tab: "artifact",
      })
    ).toBe("/issues/r?z=1&tab=artifact");
  });
});

describe("artifactDetailPath", () => {
  it("normalizes the base and encodes the key", () => {
    expect(artifactDetailPath("/issues/", "a b")).toBe("/issues/a%20b");
    expect(artifactDetailPath("/", "k")).toBe("//k");
    expect(artifactDetailPath("", "k")).toBe("//k");
  });
});
