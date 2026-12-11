"use strict";

const { app } = require("electron");

const ROUTE = "#/initial-route";

app.once("browser-window-created", (_event, win) => {
  const realLoadUrl = win.loadURL.bind(win);
  let armed = true;
  win.loadURL = (url, options) => {
    const routed = armed && !String(url).includes("#") ? `${url}${ROUTE}` : url;
    armed = false;
    return realLoadUrl(routed, options);
  };
});
