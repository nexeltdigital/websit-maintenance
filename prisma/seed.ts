import "dotenv/config";
import bcrypt from "bcryptjs";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

/**
 * Seed is intentionally conservative:
 *  - Creates/updates the platform administrator from SEED_ADMIN_*.
 *  - Writes default platform settings without overwriting existing values.
 *  - Optionally adds a few reserved-domain demo records (example.com etc.).
 *    Demo records are NOT authorized and NOT monitored, so no real third-party
 *    website is ever scanned by seeding alone.
 *  - Never creates fake scans, issues, scores or reports.
 */
async function main() {
  const email = (process.env.SEED_ADMIN_EMAIL ?? "admin@nexelt-website-manager-agent.local").trim().toLowerCase();
  const password = process.env.SEED_ADMIN_PASSWORD ?? "ChangeMe123!";
  const name = process.env.SEED_ADMIN_NAME ?? "Platform Admin";

  if (password.length < 10) {
    throw new Error("SEED_ADMIN_PASSWORD must be at least 10 characters.");
  }

  const passwordHash = await bcrypt.hash(password, 12);
  const admin = await prisma.user.upsert({
    where: { email },
    create: { email, name, passwordHash, role: "ADMIN", active: true },
    update: { name, role: "ADMIN", active: true },
  });
  console.log(`✓ Administrator ready: ${admin.email}`);

  await prisma.setting.upsert({
    where: { key: "platform" },
    create: {
      key: "platform",
      value: {
        scanConcurrency: 2,
        requestsPerMinute: 30,
        notificationsEnabled: true,
        notificationChannels: ["console"],
        sslWarningDays: 21,
        performanceDropThreshold: 15,
        aiProvider: process.env.AI_PROVIDER === "none" ? "none" : process.env.AI_PROVIDER || "none",
        aiModel: process.env.AI_MODEL || "",
        dailyDigest: false,
        maintenanceWindow: "",
        defaultFrequency: "WEEKLY",
      },
    },
    update: {},
  });
  console.log("✓ Platform settings ready");

  const seedDemo = (process.env.SEED_DEMO_WEBSITES ?? "true").toLowerCase() !== "false";
  if (seedDemo) {
    const demos = [
      {
        name: "Example — Corporate Site",
        url: "https://example.com",
        clientName: "Demo Client A",
        technology: "STATIC" as const,
        hostingProvider: "Reserved domain",
        serverType: "Static hosting",
        tags: ["demo", "reserved-domain"],
      },
      {
        name: "Example — WordPress Brochure",
        url: "https://example.org",
        clientName: "Demo Client B",
        technology: "WORDPRESS" as const,
        hostingProvider: "Reserved domain",
        serverType: "Apache / PHP",
        tags: ["demo", "reserved-domain"],
      },
      {
        name: "Example — Laravel Portal",
        url: "https://example.net",
        clientName: "Demo Client C",
        technology: "LARAVEL" as const,
        hostingProvider: "Reserved domain",
        serverType: "Nginx / PHP-FPM",
        tags: ["demo", "reserved-domain"],
      },
    ];

    for (const demo of demos) {
      await prisma.website.upsert({
        where: { url: demo.url },
        create: {
          ...demo,
          frequency: "MANUAL",
          authorized: false,
          monitoringEnabled: false,
          notes:
            "Demo record using a reserved example domain. Authorize and enable monitoring only after confirming permission. Seeded data contains no scans or issues.",
        },
        update: {},
      });
    }
    console.log(`✓ Demo inventory ready (${demos.length} records, unauthorized, monitoring off)`);
  } else {
    console.log("· Demo websites skipped (SEED_DEMO_WEBSITES=false)");
  }

  console.log("\nSeed complete.");
  console.log(`Login: ${email}`);
  console.log("Change the seed password immediately in any non-local environment.");
}

main()
  .catch((error) => {
    console.error("Seed failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
