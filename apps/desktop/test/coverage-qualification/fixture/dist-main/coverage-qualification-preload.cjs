"use strict";

const { contextBridge, ipcRenderer } = require("electron");

function sendTail() {
  ipcRenderer.send("qual-tail");
}

function onTailReply(callback) {
  ipcRenderer.on("qual-tail-reply", () => callback());
}

contextBridge.exposeInMainWorld("qual", { tail: sendTail, onTailReply });
