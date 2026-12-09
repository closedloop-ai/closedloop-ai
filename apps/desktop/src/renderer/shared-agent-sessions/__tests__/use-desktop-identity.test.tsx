import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DesktopAuthStatus } from "../../../shared/contracts";
import type { DesktopIdentity } from "../../types/desktop-api";
import {
  resetDesktopIdentityCacheForTests,
  useDesktopIdentity,
} from "../use-desktop-identity";

const IDENTITY: DesktopIdentity = {
  email: "ada@example.com",
  firstName: "Ada",
  lastName: "Lovelace",
  organizationId: "org-1",
  organizationName: "Acme",
  organizationSlug: "acme",
  userId: "u-1",
};

function installIdentity(impl: () => Promise<DesktopIdentity | null>) {
  const getDesktopIdentity = vi.fn(impl);
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: { getDesktopIdentity },
  });
  return getDesktopIdentity;
}

afterEach(() => {
  Reflect.deleteProperty(window, "desktopApi");
  resetDesktopIdentityCacheForTests();
});

describe("useDesktopIdentity (ISS-5366)", () => {
  it("reports unresolved before the fetch settles, then the identity", async () => {
    installIdentity(() => Promise.resolve(IDENTITY));

    const { result } = renderHook(() =>
      useDesktopIdentity(DesktopAuthStatus.Authenticated, "user-1")
    );

    expect(result.current.identity).toBeNull();
    expect(result.current.isResolved).toBe(false);

    await waitFor(() => expect(result.current.isResolved).toBe(true));
    expect(result.current.identity).toEqual(IDENTITY);
  });

  it("serves a later mount SYNCHRONOUSLY from cache, with no pending window", async () => {
    const getDesktopIdentity = installIdentity(() => Promise.resolve(IDENTITY));

    const first = renderHook(() =>
      useDesktopIdentity(DesktopAuthStatus.Authenticated, "u-1")
    );
    await waitFor(() => expect(first.result.current.isResolved).toBe(true));

    const second = renderHook(() =>
      useDesktopIdentity(DesktopAuthStatus.Authenticated, "u-1")
    );

    expect(second.result.current.identity).toEqual(IDENTITY);
    expect(second.result.current.isResolved).toBe(true);
    await waitFor(() =>
      expect(getDesktopIdentity.mock.calls.length).toBeGreaterThan(1)
    );
  });

  it("shares ONE in-flight request across concurrent mounts", async () => {
    const getDesktopIdentity = installIdentity(() => Promise.resolve(IDENTITY));

    const a = renderHook(() =>
      useDesktopIdentity(DesktopAuthStatus.Authenticated, "u-1")
    );
    const b = renderHook(() =>
      useDesktopIdentity(DesktopAuthStatus.Authenticated, "u-1")
    );

    await waitFor(() => expect(a.result.current.isResolved).toBe(true));
    await waitFor(() => expect(b.result.current.isResolved).toBe(true));

    expect(getDesktopIdentity).toHaveBeenCalledTimes(1);
  });

  it("treats signed-out as a SETTLED absence and issues no IPC", () => {
    const getDesktopIdentity = installIdentity(() => Promise.resolve(IDENTITY));

    const { result } = renderHook(() =>
      useDesktopIdentity(DesktopAuthStatus.SignedOut, null)
    );

    expect(result.current.identity).toBeNull();
    expect(result.current.isResolved).toBe(true);
    expect(getDesktopIdentity).not.toHaveBeenCalled();
  });

  it("settles to no identity when the fetch rejects", async () => {
    installIdentity(() => Promise.reject(new Error("boom")));

    const { result } = renderHook(() =>
      useDesktopIdentity(DesktopAuthStatus.Authenticated, "u-1")
    );

    await waitFor(() => expect(result.current.isResolved).toBe(true));
    expect(result.current.identity).toBeNull();
  });

  it("does NOT cache a failed read: a later mount starts pending and re-reads", async () => {
    let attempt = 0;
    const getDesktopIdentity = installIdentity(() => {
      attempt += 1;
      return attempt === 1
        ? Promise.reject(new Error("boom"))
        : Promise.resolve(IDENTITY);
    });

    const first = renderHook(() =>
      useDesktopIdentity(DesktopAuthStatus.Authenticated, "u-1")
    );
    await waitFor(() => expect(first.result.current.isResolved).toBe(true));
    expect(first.result.current.identity).toBeNull();

    const second = renderHook(() =>
      useDesktopIdentity(DesktopAuthStatus.Authenticated, "u-1")
    );

    expect(second.result.current.isResolved).toBe(false);
    expect(second.result.current.identity).toBeNull();

    await waitFor(() => expect(second.result.current.isResolved).toBe(true));
    expect(second.result.current.identity).toEqual(IDENTITY);
    expect(getDesktopIdentity).toHaveBeenCalledTimes(2);
  });

  it("DOES cache a read that answered 'no identity', with no pending window", async () => {
    const getDesktopIdentity = installIdentity(() => Promise.resolve(null));

    const first = renderHook(() =>
      useDesktopIdentity(DesktopAuthStatus.Authenticated, "u-1")
    );
    await waitFor(() => expect(first.result.current.isResolved).toBe(true));

    const second = renderHook(() =>
      useDesktopIdentity(DesktopAuthStatus.Authenticated, "u-1")
    );

    expect(second.result.current.isResolved).toBe(true);
    expect(second.result.current.identity).toBeNull();
    await waitFor(() =>
      expect(getDesktopIdentity.mock.calls.length).toBeGreaterThan(1)
    );
  });

  it("settles when the bridge is absent rather than pending forever", async () => {
    Reflect.deleteProperty(window, "desktopApi");
    Object.defineProperty(window, "desktopApi", {
      configurable: true,
      value: {},
    });

    const { result } = renderHook(() =>
      useDesktopIdentity(DesktopAuthStatus.Authenticated, "u-1")
    );

    await waitFor(() => expect(result.current.isResolved).toBe(true));
    expect(result.current.identity).toBeNull();
  });
});
