import { randomUUID } from "node:crypto";
import { prisma } from "./db";

// Short-lived ownership across processes, without holding a connection during network I/O.
export async function withLease<T>(name: string, work: () => Promise<T>): Promise<T | undefined> {
  const key = "lease:" + name;
  const owner = randomUUID();
  const created = await prisma.setting.createMany({ data: [{ key, value: owner }], skipDuplicates: true });
  if (!created.count) {
    const taken = await prisma.setting.updateMany({
      where: { key, updatedAt: { lt: new Date(Date.now() - 5 * 60_000) } },
      data: { value: owner },
    });
    if (!taken.count) return;
  }
  const where = { key, value: { equals: owner } };
  const heartbeat = setInterval(() => {
    void prisma.setting.updateMany({ where, data: { updatedAt: new Date() } })
      .catch(() => console.warn("[lease] heartbeat failed", name));
  }, 60_000);
  heartbeat.unref();
  try {
    return await work();
  } finally {
    clearInterval(heartbeat);
    await prisma.setting.deleteMany({ where }).catch(() => console.warn("[lease] release failed", name));
  }
}
