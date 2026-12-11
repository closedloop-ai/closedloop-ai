function startupOnly() {
  globalThis.w("startupOnly");
  return 1;
}

function onDemand() {
  globalThis.w("onDemand");
  return 2;
}

function neverCalled() {
  globalThis.w("neverCalled");
  return 3;
}

function beforeAbort() {
  globalThis.w("beforeAbort");
}

function afterAbort() {
  globalThis.w("afterAbort");
}

function tryAbortedNavigation() {
  globalThis.w("tryAbortedNavigation");
  beforeAbort();
  location.href = "app://renderer/never-allowed.html";
  setTimeout(afterAbort, 0);
}

startupOnly();
globalThis.onDemand = onDemand;
globalThis.neverCalled = neverCalled;
globalThis.tryAbortedNavigation = tryAbortedNavigation;
