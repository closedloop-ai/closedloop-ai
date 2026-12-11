"use strict";

const { ipcMain } = require("electron");

const BEGIN_SIGN_IN_CHANNEL = "desktop:begin-desktop-sign-in";
const CANCEL_SIGN_IN_CHANNEL = "desktop:cancel-desktop-sign-in";
const CONFIRM_SIGN_IN_CHANNEL = "desktop:confirm-desktop-sign-in";
const AUTH_STATE_CHANGED_CHANNEL = "desktop:auth-state-changed";

const GATE_KEY = "__clE2eSignInAccountConfirmationGate";

const HELD_ACCOUNT = {
  userId: "iss-11345-user",
  organizationId: "iss-11345-org",
  email: "someone-else@iss-11345.test",
  firstName: "Someone",
  lastName: "Else",
  organizationName: "Their Org",
};

const SIGNED_OUT = { status: "signed_out", userId: null, organizationId: null };

if (process.env.CL_E2E_SIGN_IN_ACCOUNT_CONFIRMATION_GATE === "1") {
  const gate = {
    confirmationsRequested: 0,
    cancels: 0,
    confirms: 0,
    settle: null,
  };
  globalThis[GATE_KEY] = gate;

  let sender = null;
  const answer = () => {
    sender?.send(AUTH_STATE_CHANGED_CHANNEL, SIGNED_OUT);
    gate.settle?.({ ok: false, reason: "cancelled" });
    gate.settle = null;
  };

  const registerHandler = ipcMain.handle.bind(ipcMain);
  ipcMain.handle = (channel, listener) => {
    if (channel === BEGIN_SIGN_IN_CHANNEL) {
      return registerHandler(channel, (event, ...args) => {
        const options = args[3];
        if (!options?.confirmAccount) {
          return { ok: false, reason: "unavailable" };
        }
        gate.confirmationsRequested += 1;
        sender = event.sender;
        sender.send(AUTH_STATE_CHANGED_CHANNEL, {
          status: "exchanging",
          userId: null,
          organizationId: null,
          pendingAccount: HELD_ACCOUNT,
        });
        return new Promise((resolve) => {
          gate.settle = resolve;
        });
      });
    }
    if (channel === CANCEL_SIGN_IN_CHANNEL) {
      return registerHandler(channel, () => {
        gate.cancels += 1;
        answer();
      });
    }
    if (channel === CONFIRM_SIGN_IN_CHANNEL) {
      return registerHandler(channel, () => {
        gate.confirms += 1;
        answer();
      });
    }
    return registerHandler(channel, listener);
  };
}
