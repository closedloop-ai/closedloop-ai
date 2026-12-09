function childMain() {
  globalThis.w("childMain");
}

function closeSelf() {
  globalThis.w("closeSelf");
  window.close();
}

childMain();
globalThis.closeSelf = closeSelf;
