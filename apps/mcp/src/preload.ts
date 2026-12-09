require.extensions;
const Module = require("node:module");
const originalResolve = Module._resolveFilename;
Module._resolveFilename = function (
  request: string,
  parent: unknown,
  isMain: boolean,
  options: unknown
) {
  if (request === "server-only") {
    return require.resolve("./server-only-noop.cjs");
  }
  return originalResolve.call(this, request, parent, isMain, options);
};
