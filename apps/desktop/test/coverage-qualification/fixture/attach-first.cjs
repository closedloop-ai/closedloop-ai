"use strict";

const { app } = require("electron");

app.prependListener("web-contents-created", (_event, wc) => {
  wc.debugger.attach("1.3");
});
