function onPagehide() {
  globalThis.w("onPagehide");
}

function onVisibility() {
  globalThis.w("onVisibility");
}

function onUnload() {
  globalThis.w("onUnload");
}

function tick5() {
  globalThis.w("tick5");
}

function tailTick() {
  globalThis.w("tailTick");
  window.qual?.tail();
}

function onTailReply() {
  globalThis.w("onTailReply");
  localStorage.setItem(
    "qualTailReplies",
    String(Number(localStorage.getItem("qualTailReplies") ?? 0) + 1)
  );
}

function armReloadTail() {
  globalThis.w("armReloadTail");
  setTimeout(tick5, 5);
  location.reload();
}

function startTail() {
  globalThis.w("startTail");
  window.qual?.onTailReply(onTailReply);
  setInterval(tailTick, 5);
}

window.addEventListener("pagehide", onPagehide);
window.addEventListener("unload", onUnload);
document.addEventListener("visibilitychange", onVisibility);
globalThis.armReloadTail = armReloadTail;
globalThis.startTail = startTail;
