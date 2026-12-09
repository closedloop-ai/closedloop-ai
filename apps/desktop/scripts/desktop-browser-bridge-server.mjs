import { Server } from "socket.io";
import {
  desktopBrowserBridgeErrorReason,
  desktopBrowserBridgeEvent,
  desktopBrowserBridgeHostExpiredMessage,
  desktopBrowserBridgeHostRejoinWindowMs,
  desktopBrowserBridgeInvalidRequestMessage,
  desktopBrowserBridgeMinimumTokenLength,
  desktopBrowserBridgePath,
  desktopBrowserBridgePayloadTooLargeMessage,
  desktopBrowserBridgeRequestTooLargeMessage,
  desktopBrowserBridgeRole,
} from "../src/shared/desktop-browser-bridge-contract.mjs";
import {
  classifyBridgeRequest,
  desktopBrowserBridgeLimits,
  desktopBrowserBridgeRequestOutcome,
  isWithinBridgePayloadLimit,
  parseBridgeCallback,
  parseBridgeManifest,
  parseBridgeResponse,
} from "../src/shared/desktop-browser-bridge-schema.mjs";

export function startDesktopBrowserBridgeServer(options) {
  const { allowedOrigin, clientToken, hostToken, httpServer } = options;
  const now = options.now ?? (() => Date.now());
  if (!isLoopbackOrigin(allowedOrigin)) {
    throw new Error("Desktop browser bridge requires a loopback Vite origin");
  }
  if (!(isLaunchToken(hostToken) && isLaunchToken(clientToken))) {
    throw new Error("Desktop browser bridge requires 256-bit launch tokens");
  }
  if (hostToken === clientToken) {
    throw new Error("Desktop browser bridge roles need distinct tokens");
  }
  const roleTokens = Object.freeze({
    [desktopBrowserBridgeRole.Client]: clientToken,
    [desktopBrowserBridgeRole.Host]: hostToken,
  });

  const io = new Server(httpServer, {
    allowRequest: (request, callback) => {
      callback(null, request.headers.origin === allowedOrigin);
    },
    maxHttpBufferSize: desktopBrowserBridgeLimits.payloadBytes * 2,
    path: desktopBrowserBridgePath,
    serveClient: false,
    transports: ["websocket"],
  });

  let hostSocketId = null;
  let manifest = null;
  let hostRejoinDeadline = now() + desktopBrowserBridgeHostRejoinWindowMs;

  io.use((socket, next) => {
    const auth = socket.handshake.auth;
    if (!isRecord(auth)) {
      next(new Error("Desktop browser bridge authentication failed"));
      return;
    }

    const role = auth.role;
    if (
      role !== desktopBrowserBridgeRole.Host &&
      role !== desktopBrowserBridgeRole.Client
    ) {
      next(new Error("Desktop browser bridge role is invalid"));
      return;
    }
    if (auth.token !== roleTokens[role]) {
      next(new Error("Desktop browser bridge authentication failed"));
      return;
    }
    if (role === desktopBrowserBridgeRole.Host && hostSocketId !== null) {
      next(new Error("Desktop browser bridge already has a host"));
      return;
    }
    if (role === desktopBrowserBridgeRole.Host && now() > hostRejoinDeadline) {
      next(new Error(desktopBrowserBridgeHostExpiredMessage));
      return;
    }

    socket.data.role = role;
    if (role === desktopBrowserBridgeRole.Host) {
      hostSocketId = socket.id;
    }
    next();
  });

  io.on("connection", (socket) => {
    const role = socket.data.role;
    if (role === desktopBrowserBridgeRole.Host) {
      registerHostSocket(socket);
      return;
    }
    registerClientSocket(socket);
  });

  return {
    close: async () => {
      await io.close();
    },
  };

  function registerHostSocket(socket) {
    socket.on(desktopBrowserBridgeEvent.manifest, (candidate) => {
      const parsed = parseBridgeManifest(candidate);
      if (parsed === null) {
        return;
      }
      manifest = parsed;
      io.to(CLIENT_ROOM).emit(desktopBrowserBridgeEvent.manifest, manifest);
    });

    socket.on(desktopBrowserBridgeEvent.response, (payload) => {
      const response = parseBridgeResponse(payload);
      if (response === null) {
        return;
      }
      if (!isWithinBridgePayloadLimit(response)) {
        io.to(response.clientId).emit(desktopBrowserBridgeEvent.response, {
          clientId: response.clientId,
          error: {
            message: desktopBrowserBridgePayloadTooLargeMessage,
            reason: desktopBrowserBridgeErrorReason.PayloadTooLarge,
          },
          requestId: response.requestId,
        });
        return;
      }
      io.to(response.clientId).emit(
        desktopBrowserBridgeEvent.response,
        response
      );
    });

    socket.on(desktopBrowserBridgeEvent.callback, (payload) => {
      const callback = parseBridgeCallback(payload);
      if (callback === null || !isWithinBridgePayloadLimit(callback)) {
        return;
      }
      io.to(callback.clientId).emit(
        desktopBrowserBridgeEvent.callback,
        callback
      );
    });

    socket.on("disconnect", () => {
      if (hostSocketId !== socket.id) {
        return;
      }
      hostSocketId = null;
      manifest = null;
      hostRejoinDeadline = now() + desktopBrowserBridgeHostRejoinWindowMs;
      io.to(CLIENT_ROOM).emit(desktopBrowserBridgeEvent.hostDisconnected);
    });
  }

  function registerClientSocket(socket) {
    socket.join(CLIENT_ROOM);
    if (manifest !== null) {
      socket.emit(desktopBrowserBridgeEvent.manifest, manifest);
    }

    socket.on(desktopBrowserBridgeEvent.request, (payload) => {
      const classified = classifyBridgeRequest(payload);
      if (classified.outcome !== desktopBrowserBridgeRequestOutcome.Accepted) {
        refuseClientRequest(socket, payload, classified.outcome);
        return;
      }
      const request = classified.request;
      if (hostSocketId === null) {
        socket.emit(desktopBrowserBridgeEvent.response, {
          clientId: socket.id,
          error: {
            message: "Desktop browser bridge host is unavailable",
            reason: desktopBrowserBridgeErrorReason.HostUnavailable,
          },
          requestId: request.requestId,
        });
        return;
      }
      io.to(hostSocketId).emit(desktopBrowserBridgeEvent.request, {
        ...request,
        clientId: socket.id,
      });
    });

    socket.on("disconnect", () => {
      if (hostSocketId === null) {
        return;
      }
      io.to(hostSocketId).emit(desktopBrowserBridgeEvent.clientDisconnected, {
        clientId: socket.id,
      });
    });
  }
}

function isLaunchToken(value) {
  return (
    typeof value === "string" &&
    value.length >= desktopBrowserBridgeMinimumTokenLength
  );
}

function isLoopbackOrigin(value) {
  try {
    const url = new URL(value);
    return (
      url.protocol === "http:" &&
      (url.hostname === "127.0.0.1" || url.hostname === "localhost")
    );
  } catch {
    return false;
  }
}

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const CLIENT_ROOM = "desktop-browser-bridge:clients";

function refuseClientRequest(socket, payload, outcome) {
  const requestId = readRefusableRequestId(payload);
  if (requestId === null) {
    return;
  }
  socket.emit(desktopBrowserBridgeEvent.response, {
    clientId: socket.id,
    error: clientRequestRefusalError(outcome),
    requestId,
  });
}

function clientRequestRefusalError(outcome) {
  if (outcome === desktopBrowserBridgeRequestOutcome.TooLarge) {
    return {
      message: desktopBrowserBridgeRequestTooLargeMessage,
      reason: desktopBrowserBridgeErrorReason.PayloadTooLarge,
    };
  }
  return {
    message: desktopBrowserBridgeInvalidRequestMessage,
    reason: desktopBrowserBridgeErrorReason.InvalidRequest,
  };
}

function readRefusableRequestId(payload) {
  if (!isRecord(payload)) {
    return null;
  }
  const requestId = payload.requestId;
  const isUsable =
    typeof requestId === "string" &&
    requestId.length > 0 &&
    requestId.length <= desktopBrowserBridgeLimits.identifierLength;
  if (isUsable) {
    return requestId;
  }
  return null;
}
