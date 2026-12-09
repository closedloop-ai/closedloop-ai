function frameDone() {
  globalThis.w("frameDone");
}

function hostMain() {
  globalThis.w("hostMain");
  const mode = new URLSearchParams(location.search).get("mode") ?? "kept";
  const frame = document.createElement("iframe");
  if (mode === "blank") {
    frame.src = "about:blank";
    frame.addEventListener("load", () => {
      frame.contentWindow.eval("void 0");
      frameDone();
    });
  } else {
    frame.src = "frame.html";
    frame.addEventListener(
      "load",
      () => {
        if (mode === "navigate") {
          frame.addEventListener("load", frameDone, { once: true });
          frame.src = "about:blank";
        } else {
          if (mode === "remove") {
            frame.remove();
          }
          frameDone();
        }
      },
      { once: true }
    );
  }
  document.body.append(frame);
}

hostMain();
