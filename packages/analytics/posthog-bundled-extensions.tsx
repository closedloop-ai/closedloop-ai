/// <reference path="./posthog-recorder.d.ts" />
"use client";

import "posthog-js-shipped/dist/tracing-headers";
import "posthog-js-shipped/dist/dead-clicks-autocapture";
import { reportClientFailure } from "./report-client-failure";

export function PostHogBundledExtensions() {
  loadRecorderFromBundle();
  return null;
}

type LoadExternalDependency = (
  posthog: unknown,
  kind: string,
  callback: (error?: unknown) => void
) => void;

const RECORDER_SCRIPTS = new Set([
  "lazy-recorder",
  "posthog-recorder",
  "recorder",
  "recorder-v2",
]);

type PosthogExtensions = { loadExternalDependency?: LoadExternalDependency };

const LOADER_PROPERTY = "loadExternalDependency";

const bundledLoaders = new WeakSet<LoadExternalDependency>();

function loadRecorderFromBundle(): void {
  if (globalThis.window === undefined) {
    return;
  }
  const extensions = posthogExtensions();
  const installed = Object.getOwnPropertyDescriptor(
    extensions,
    LOADER_PROPERTY
  )?.get?.();
  if (installed && bundledLoaders.has(installed)) {
    return;
  }
  let posthogLoader = extensions.loadExternalDependency;
  const bundled: LoadExternalDependency = (posthog, kind, callback) => {
    if (RECORDER_SCRIPTS.has(kind)) {
      import("posthog-js-shipped/dist/posthog-recorder").then(
        () => callback(),
        (error: unknown) => {
          reportClientFailure(error);
          callback(error);
        }
      );
      return;
    }
    if (posthogLoader) {
      posthogLoader(posthog, kind, callback);
      return;
    }
    const error = new Error(`posthog-js installed no loader for ${kind}`);
    reportClientFailure(error);
    callback(error);
  };
  bundledLoaders.add(bundled);
  Object.defineProperty(extensions, LOADER_PROPERTY, {
    configurable: true,
    enumerable: true,
    get: () => bundled,
    set: (next: LoadExternalDependency | undefined) => {
      if (next !== bundled) {
        posthogLoader = next;
      }
    },
  });
}

function posthogExtensions(): PosthogExtensions {
  const existing: PosthogExtensions | undefined = Reflect.get(
    globalThis,
    "__PosthogExtensions__"
  );
  if (existing) {
    return existing;
  }
  const created: PosthogExtensions = {};
  Reflect.set(globalThis, "__PosthogExtensions__", created);
  return created;
}
