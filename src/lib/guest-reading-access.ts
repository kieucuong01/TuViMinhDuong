import "server-only";

import { createHash, randomBytes } from "node:crypto";
import { isCheckoutGuestUser, type SessionUser } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { FULL_READING_PACKAGES } from "@/lib/full-reading-packages";

const RECOVERY_LINK_LIFETIME_MS = 365 * 24 * 60 * 60 * 1000;
const GROUP_READING_SIZES = FULL_READING_PACKAGES.map(({ slots }) => slots).filter(slots => slots > 1);

function recoveryTokenHash(token: string) {
  return `checkout_recovery_${createHash("sha256").update(token).digest("hex")}`;
}

export async function hasVerifiedGuestReadingPurchase(user: SessionUser | null | undefined) {
  if (user?.role !== "USER" || !isCheckoutGuestUser(user)) return false;
  const db = getDb();
  if (!db) return false;

  return Boolean(await db.paymentOrder.findFirst({
    where: {
      userId: user.id,
      status: "PAID",
      paidAt: { not: null },
      coins: 0,
      amountVnd: { gt: 0 },
      paymentLinkId: { not: null },
      NOT: { paymentLinkId: { startsWith: "demo-" } },
      OR: [
        { rawPayload: { path: ["directReading", "type"], equals: "FULL" } },
        { readingPackageSize: { in: GROUP_READING_SIZES } },
      ],
    },
    select: { id: true },
  }));
}

export async function rotateGuestReadingAccessToken(user: SessionUser | null) {
  if (!user || !(await hasVerifiedGuestReadingPurchase(user))) return null;
  const db = getDb();
  if (!db) return null;

  // One row per guest lets successful rotations replace earlier links atomically.
  const id = `guest-reading-recovery:${user.id}`;
  const token = randomBytes(32).toString("base64url");
  const stored = {
    token: recoveryTokenHash(token),
    expiresAt: new Date(Date.now() + RECOVERY_LINK_LIFETIME_MS),
  };
  await db.session.upsert({
    where: { id },
    create: { id, userId: user.id, ...stored },
    update: stored,
  });
  return token;
}

export async function resolveGuestReadingAccessToken(token: string): Promise<SessionUser | null> {
  const db = getDb();
  if (!db) return null;

  const session = await db.session.findUnique({
    where: { token: recoveryTokenHash(token) },
    select: {
      expiresAt: true,
      user: { select: { id: true, email: true, name: true, role: true, coinBalance: true } },
    },
  });
  if (!session || session.expiresAt <= new Date()) return null;

  const user = { ...session.user, name: session.user.name || "Khách xem lá số" };
  return (await hasVerifiedGuestReadingPurchase(user)) ? user : null;
}
