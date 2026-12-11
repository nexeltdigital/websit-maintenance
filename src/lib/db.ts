import { PrismaClient } from "@prisma/client";

const READ_OPERATIONS = new Set([
  "findUnique",
  "findUniqueOrThrow",
  "findFirst",
  "findFirstOrThrow",
  "findMany",
  "count",
  "aggregate",
  "groupBy",
]);

const TRANSIENT_CODES = new Set(["P1001", "P1008", "P1017", "P2024", "P2037"]);
const TRANSIENT_MESSAGE =
  /Can't reach database server|Server has closed the connection|Connection refused|Connection reset|Timed out fetching a new connection|ECONNRESET|EPIPE/i;

/**
 * Hostinger's MariaDB closes idle connections after ~20 seconds. Prisma can
 * keep one of those closed sockets in its pool, so the first query after a
 * pause fails even though the database is healthy. Retry read-only queries so
 * the engine can discard the stale connection and reconnect.
 */
function isTransientDatabaseError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const code = (error as { code?: string }).code;
  if (code && TRANSIENT_CODES.has(code)) return true;
  return TRANSIENT_MESSAGE.test(error.message);
}

/**
 * Prisma 6.x on some shared hosts (Hostinger MariaDB + Node 22) can panic with
 * "timer has gone away". Once that happens the Rust query engine is dead and
 * every later query fails until the client is recreated.
 */
export function isPrismaPanic(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /PANIC:|non-recoverable error|Query Engine has a panic|timer has gone away/i.test(message);
}

async function withReadRetry<T>(run: () => Promise<T>): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await run();
    } catch (error) {
      lastError = error;
      if (isPrismaPanic(error)) throw error;
      if (!isTransientDatabaseError(error) || attempt === 2) throw error;
      await new Promise((resolve) => setTimeout(resolve, 200 * (attempt + 1)));
    }
  }
  throw lastError;
}

function createPrismaClient() {
  const client = new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["error", "warn"] : ["error"],
  });

  return client.$extends({
    query: {
      $allModels: {
        async $allOperations({ operation, args, query }) {
          if (!READ_OPERATIONS.has(operation)) return query(args);
          return withReadRetry(() => query(args));
        },
      },
    },
  });
}

type AppPrismaClient = ReturnType<typeof createPrismaClient>;

const globalForPrisma = globalThis as unknown as { prisma?: AppPrismaClient };

let activeClient: AppPrismaClient | undefined = globalForPrisma.prisma;

function getClient(): AppPrismaClient {
  if (!activeClient) {
    activeClient = createPrismaClient();
    if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = activeClient;
  }
  return activeClient;
}

/** Recreate the Prisma client after a query-engine panic. */
export async function resetPrismaClient(): Promise<void> {
  const previous = activeClient;
  activeClient = createPrismaClient();
  if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = activeClient;
  if (previous) {
    try {
      await previous.$disconnect();
    } catch {
      // ignore
    }
  }
}

/**
 * Delegate to the current client lazily. Model methods are resolved on every
 * access so they always use the live client (including after a reset), while
 * still returning PrismaPromise values so `$transaction([...])` keeps working.
 */
const modelProxies = new Map<string, unknown>();

export const prisma = new Proxy({} as AppPrismaClient, {
  get(_target, property) {
    if (property === "then") return undefined;
    const client = getClient();
    const value = (client as unknown as Record<string | symbol, unknown>)[property];
    if (typeof value === "function") {
      return value.bind(client);
    }
    if (value && typeof value === "object") {
      const key = String(property);
      let proxy = modelProxies.get(key);
      if (!proxy) {
        proxy = new Proxy(
          {},
          {
            get(_modelTarget, method) {
              const delegate = (getClient() as unknown as Record<string, Record<string | symbol, unknown>>)[key];
              const fn = delegate?.[method];
              return typeof fn === "function" ? fn.bind(delegate) : fn;
            },
          }
        );
        modelProxies.set(key, proxy);
      }
      return proxy;
    }
    return value;
  },
});

export default prisma;
