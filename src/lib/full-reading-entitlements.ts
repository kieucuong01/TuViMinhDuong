import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { getDb } from "@/lib/db";

function paidOrdersForUser(userId: string): Prisma.PaymentOrderWhereInput {
  return { userId, status: "PAID", paidAt: { not: null }, amountVnd: { gt: 0 }, coins: 0 };
}

function paidPackagesForUser(userId: string): Prisma.PaymentOrderWhereInput {
  return { ...paidOrdersForUser(userId), readingPackageSize: { in: [3, 6] } };
}

async function listPaidPackages(db: Prisma.TransactionClient, userId: string) {
  return db.paymentOrder.findMany({
    where: paidPackagesForUser(userId),
    orderBy: [{ paidAt: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    select: { id: true, readingPackageSize: true, _count: { select: { readingPackageUses: true } } },
  });
}

export async function lockFullReadingPurchases(tx: Prisma.TransactionClient, userId: string) {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(1988110403::integer, hashtext(${userId}))::text`;
}

export async function lockOwnedFullReadingChart(tx: Prisma.TransactionClient, userId: string, chartId: string) {
  const [chart] = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "Chart" WHERE id = ${chartId} AND "userId" = ${userId} FOR SHARE`;
  return !!chart;
}

export async function recordInitialFullReadingPackageUse(
  tx: Prisma.TransactionClient,
  use: { userId: string; chartId: string; paymentOrderId: string },
) {
  const order = await tx.paymentOrder.findFirst({
    where: { ...paidPackagesForUser(use.userId), id: use.paymentOrderId },
    select: { id: true },
  });
  if (order) await tx.readingPackageUse.createMany({ data: use, skipDuplicates: true });
}

export async function getFullReadingPackageRemaining(userId: string) {
  const db = getDb();
  if (!db) return 0;

  const packages = await listPaidPackages(db, userId);
  return packages.reduce((sum, order) => sum + Math.max(0, (order.readingPackageSize ?? 0) - order._count.readingPackageUses), 0);
}

export type FullReadingPackageUseResult =
  | { status: "opened"; readingId: string }
  | { status: "unavailable" | "forbidden" };

export async function redeemFullReadingPackage(
  userId: string,
  chartId: string,
  { existingUseOnly = false }: { existingUseOnly?: boolean } = {},
): Promise<FullReadingPackageUseResult> {
  const db = getDb();
  if (!db) return { status: "unavailable" };

  return db.$transaction(async (tx) => {
    await lockFullReadingPurchases(tx, userId);
    if (!await lockOwnedFullReadingChart(tx, userId, chartId)) return { status: "forbidden" };

    const scope = { userId, chartId, type: "FULL", scopeKey: "all" } as const;
    const reading = await tx.reading.findUnique({
      where: { userId_chartId_type_scopeKey: scope },
      select: { id: true, status: true, promptMeta: true },
    });
    if (reading?.status === "PENDING" || reading?.status === "COMPLETED") {
      return { status: "opened", readingId: reading.id };
    }

    const use = await tx.readingPackageUse.findUnique({ where: { userId_chartId: { userId, chartId } } });
    if (existingUseOnly && !use) return { status: "unavailable" };

    if (!use && reading) {
      const meta = reading.promptMeta;
      const paymentOrderId = meta && typeof meta === "object" && !Array.isArray(meta) ? meta.paymentOrderId : null;
      if (typeof paymentOrderId === "string" && await tx.paymentOrder.findFirst({
        where: { ...paidOrdersForUser(userId), id: paymentOrderId, readingPackageSize: null },
        select: { id: true },
      })) return { status: "unavailable" };
    }

    const packages = await listPaidPackages(tx, userId);
    const order = use
      ? packages.find((candidate) => candidate.id === use.paymentOrderId)
      : packages.find((candidate) => candidate._count.readingPackageUses < (candidate.readingPackageSize ?? 0));
    if (!order) return { status: "unavailable" };

    if (!use) await tx.readingPackageUse.create({ data: { userId, chartId, paymentOrderId: order.id } });

    const data = {
      status: "PENDING",
      priceCoins: 0,
      content: null,
      error: null,
      model: null,
      promptMeta: { type: scope.type, scopeKey: scope.scopeKey, source: "full-reading-package", paymentOrderId: order.id },
    } as const;
    const opened = reading
      ? await tx.reading.update({ where: { id: reading.id }, data, select: { id: true } })
      : await tx.reading.create({ data: { ...scope, ...data }, select: { id: true } });
    return { status: "opened", readingId: opened.id };
  }, { isolationLevel: "ReadCommitted" });
}
