import { randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@/generated/prisma/client";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ getDb: () => db }));

const url = process.env.FULL_READING_TEST_DATABASE_URL;
const db = url ? new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) }) : null;
const userIds: string[] = [];
const chartIds: string[] = [];

async function createOwner() {
  const id = randomUUID();
  await db!.user.create({ data: { id, email: `${id}@example.test` } });
  userIds.push(id);
  return id;
}

async function createChart(userId: string) {
  const chart = await db!.chart.create({ data: { userId, title: "Test chart", input: {}, chart: {} } });
  chartIds.push(chart.id);
  return chart.id;
}

async function createOrder(
  userId: string,
  size: number | null = 3,
  paidAt: Date | null = new Date(),
  status: "PAID" | "PENDING" = "PAID",
  chartId?: string,
) {
  return db!.paymentOrder.create({
    data: {
      userId,
      readingPackageSize: size,
      paidAt,
      status,
      orderCode: BigInt(`0x${randomUUID().slice(0, 12).replace("-", "")}`),
      amountVnd: 199000,
      coins: 0,
      ...(chartId ? { rawPayload: { directReading: { chartId, type: "FULL", scopeKey: "all" } } } : {}),
    },
  });
}

describe.skipIf(!db)("Full Reading packages in PostgreSQL", () => {
  afterEach(async () => {
    await db!.chart.deleteMany({ where: { id: { in: chartIds.splice(0) } } });
    await db!.user.deleteMany({ where: { id: { in: userIds.splice(0) } } });
  });

  afterAll(async () => {
    await db!.$disconnect();
  });

  it("applies only the purchaser's verified package to an owned chart", async () => {
    const userId = await createOwner();
    const otherUserId = await createOwner();
    const chartId = await createChart(userId);
    const otherChartId = await createChart(otherUserId);
    await createOrder(userId, null);
    await createOrder(userId, 3, null);
    await createOrder(userId, 6, new Date(), "PENDING");
    await createOrder(otherUserId, 3);

    const entitlements = await import("@/lib/full-reading-entitlements");
    expect(await entitlements.getFullReadingPackageRemaining(userId)).toBe(0);
    expect(await entitlements.redeemFullReadingPackage(userId, otherChartId)).toEqual({ status: "forbidden" });
    expect(await entitlements.redeemFullReadingPackage(userId, chartId)).toEqual({ status: "unavailable" });
  });

  it("serializes competing redemptions, keeps the oldest package first, and keeps seats used after chart deletion", async () => {
    const userId = await createOwner();
    const oldOrder = await createOrder(userId, 3, new Date("2026-01-01"));
    const newOrder = await createOrder(userId, 6, new Date("2026-12-01"));
    const chartId = await createChart(userId);
    const otherCharts = await Promise.all(Array.from({ length: 9 }, () => createChart(userId)));
    const entitlements = await import("@/lib/full-reading-entitlements");

    const [first, duplicate] = await Promise.all([
      entitlements.redeemFullReadingPackage(userId, chartId),
      entitlements.redeemFullReadingPackage(userId, chartId),
    ]);
    expect(first.status).toBe("opened");
    expect(duplicate).toEqual(first);
    expect(await db!.readingPackageUse.findUnique({ where: { userId_chartId: { userId, chartId } } })).toMatchObject({ paymentOrderId: oldOrder.id });

    const results = await Promise.all(otherCharts.map((id) => entitlements.redeemFullReadingPackage(userId, id)));
    expect(results.filter(({ status }) => status === "opened")).toHaveLength(8);
    expect(await db!.readingPackageUse.count({ where: { paymentOrderId: oldOrder.id } })).toBe(3);
    expect(await db!.readingPackageUse.count({ where: { paymentOrderId: newOrder.id } })).toBe(6);
    await db!.chart.delete({ where: { id: chartId } });
    expect(await entitlements.getFullReadingPackageRemaining(userId)).toBe(0);
  });

  it("keeps the first initial use and retries a failed package reading without a second seat", async () => {
    const userId = await createOwner();
    const chartId = await createChart(userId);
    const unusedChartId = await createChart(userId);
    const order = await createOrder(userId);
    const later = await createOrder(userId);
    const entitlements = await import("@/lib/full-reading-entitlements");

    await db!.$transaction(async (tx) => {
      await entitlements.lockFullReadingPurchases(tx, userId);
      await entitlements.recordInitialFullReadingPackageUse(tx, { userId, chartId, paymentOrderId: order.id });
      await entitlements.recordInitialFullReadingPackageUse(tx, { userId, chartId, paymentOrderId: order.id });
      await entitlements.recordInitialFullReadingPackageUse(tx, { userId, chartId, paymentOrderId: later.id });
    });
    const reading = await db!.reading.create({
      data: { userId, chartId, type: "FULL", scopeKey: "all", status: "FAILED", priceCoins: 0, error: "test", promptMeta: { paymentOrderId: order.id } },
    });
    expect(await entitlements.redeemFullReadingPackage(userId, unusedChartId, { existingUseOnly: true })).toEqual({ status: "unavailable" });
    expect(await entitlements.redeemFullReadingPackage(userId, chartId, { existingUseOnly: true })).toEqual({ status: "opened", readingId: reading.id });
    expect(await db!.reading.findUnique({ where: { id: reading.id } })).toMatchObject({
      status: "PENDING", priceCoins: 0, error: null, promptMeta: { paymentOrderId: order.id },
    });
    expect(await db!.readingPackageUse.count({ where: { paymentOrderId: later.id } })).toBe(0);
    expect(await entitlements.getFullReadingPackageRemaining(userId)).toBe(5);
  });

  it("consumes one seat across simultaneous PayOS callbacks for two confirmed packages on one chart", async () => {
    const userId = await createOwner();
    const chartId = await createChart(userId);
    const three = await createOrder(userId, 3, null, "PENDING", chartId);
    const six = await createOrder(userId, 6, null, "PENDING", chartId);
    const { completePaidReadingOrder } = await import("@/lib/payos");
    const { getFullReadingPackageRemaining } = await import("@/lib/full-reading-entitlements");

    const settlements = await Promise.all([three, six, three, six].map((order) => completePaidReadingOrder(db!, order, { status: "PAID" })));
    const reading = await db!.reading.findFirstOrThrow({ where: { userId, chartId } });
    const use = await db!.readingPackageUse.findUniqueOrThrow({ where: { userId_chartId: { userId, chartId } } });
    expect(settlements.map((settlement) => settlement?.readingId)).toEqual(Array(4).fill(reading.id));
    expect(reading.promptMeta).toMatchObject({ paymentOrderId: use.paymentOrderId });
    expect(await db!.paymentOrder.count({ where: { userId, status: "PAID", paidAt: { not: null } } })).toBe(2);
    expect(await getFullReadingPackageRemaining(userId)).toBe(8);
  });

  it("keeps all seats from a confirmed payment after its original chart was deleted", async () => {
    const userId = await createOwner();
    const chartId = await createChart(userId);
    const nextChartId = await createChart(userId);
    const order = await createOrder(userId, 3, null, "PENDING", chartId);
    await db!.chart.delete({ where: { id: chartId } });
    const { completePaidReadingOrder } = await import("@/lib/payos");
    const entitlements = await import("@/lib/full-reading-entitlements");

    expect(await completePaidReadingOrder(db!, order, { status: "PAID" })).toMatchObject({ status: "PAID", readingId: null });
    expect(await entitlements.getFullReadingPackageRemaining(userId)).toBe(3);
    expect(await entitlements.redeemFullReadingPackage(userId, nextChartId)).toMatchObject({ status: "opened" });
    expect(await entitlements.getFullReadingPackageRemaining(userId)).toBe(2);
  });

  it("keeps the payment when its original chart deletion wins the row lock", async () => {
    const userId = await createOwner();
    const chartId = await createChart(userId);
    const order = await createOrder(userId, 3, null, "PENDING", chartId);
    const { completePaidReadingOrder } = await import("@/lib/payos");
    const { getFullReadingPackageRemaining } = await import("@/lib/full-reading-entitlements");
    const deleted = Promise.withResolvers<number>();
    const release = Promise.withResolvers<void>();
    const removing = db!.$transaction(async (tx) => {
      const [session] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
      await tx.chart.delete({ where: { id: chartId } });
      deleted.resolve(session.pid);
      await release.promise;
    });

    const pid = await deleted.promise;
    const settling = completePaidReadingOrder(db!, order, { status: "PAID" }).catch((error: unknown) => error);
    try {
      await expect.poll(async () => {
        const [waiting] = await db!.$queryRaw<{ found: boolean }[]>`
          SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE ${pid}::integer = ANY (pg_blocking_pids(pid))) AS found`;
        return waiting.found;
      }).toBe(true);
    } finally {
      release.resolve();
      await removing;
    }
    expect(await settling).toMatchObject({ status: "PAID", readingId: null });
    expect(await getFullReadingPackageRemaining(userId)).toBe(3);
  });

  it("preserves a failed report's verified personal payment when a separate package is paid", async () => {
    const userId = await createOwner();
    const chartId = await createChart(userId);
    const personal = await createOrder(userId, null, new Date(), "PAID", chartId);
    const six = await createOrder(userId, 6, null, "PENDING", chartId);
    const reading = await db!.reading.create({
      data: { userId, chartId, type: "FULL", scopeKey: "all", status: "FAILED", priceCoins: 0, promptMeta: { paymentOrderId: personal.id } },
    });
    const { completePaidReadingOrder } = await import("@/lib/payos");
    const entitlements = await import("@/lib/full-reading-entitlements");

    expect(await completePaidReadingOrder(db!, six, { status: "PAID" })).toMatchObject({ status: "PAID", readingId: reading.id });
    expect(await entitlements.redeemFullReadingPackage(userId, chartId)).toEqual({ status: "unavailable" });
    expect(await db!.reading.findUnique({ where: { id: reading.id } })).toMatchObject({ status: "FAILED", promptMeta: { paymentOrderId: personal.id } });
    expect(await entitlements.getFullReadingPackageRemaining(userId)).toBe(6);
  });
});
