import { type Mock, vi } from "vitest";

type PrimitiveMock = Mock<(...args: never[]) => unknown>;

type ModuleMockFactory = (
  importOriginal: () => Promise<object>
) => Promise<object>;

export const routeAuthPrimitives: Record<
  | "clerkAuth"
  | "findOrCreateUser"
  | "resolveDesktopSessionContext"
  | "getDesktopManagedPopRequestFailure"
  | "waitUntil",
  PrimitiveMock
> = {
  clerkAuth: vi.fn(),
  findOrCreateUser: vi.fn(),
  resolveDesktopSessionContext: vi.fn(),
  getDesktopManagedPopRequestFailure: vi.fn(),
  waitUntil: vi.fn(),
};

export const routeAuthModuleMocks: {
  clerkServer: () => object;
  findOrCreateUser: () => object;
  desktopSessionAuth: () => object;
  desktopManagedPop: ModuleMockFactory;
  vercelFunctions: ModuleMockFactory;
} = {
  clerkServer: () => ({ auth: routeAuthPrimitives.clerkAuth }),
  findOrCreateUser: () => ({
    findOrCreateUser: routeAuthPrimitives.findOrCreateUser,
  }),
  desktopSessionAuth: () => ({
    resolveDesktopSessionContext:
      routeAuthPrimitives.resolveDesktopSessionContext,
  }),
  desktopManagedPop: async (importOriginal: () => Promise<object>) => ({
    ...(await importOriginal()),
    getDesktopManagedPopRequestFailure:
      routeAuthPrimitives.getDesktopManagedPopRequestFailure,
  }),
  vercelFunctions: async (importOriginal: () => Promise<object>) => ({
    ...(await importOriginal()),
    waitUntil: routeAuthPrimitives.waitUntil,
  }),
};
