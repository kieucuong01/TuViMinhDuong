import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getDb: vi.fn(),
  getCurrentUser: vi.fn(),
  setSession: vi.fn(),
  findPurchase: vi.fn(),
  upsertSession: vi.fn(),
  findSession: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ getDb: mocks.getDb }));
vi.mock("@/lib/auth", () => ({
  getCurrentUser: mocks.getCurrentUser,
  setSession: mocks.setSession,
  isCheckoutGuestUser: (user?: { email: string } | null) =>
    Boolean(user?.email.endsWith("@checkout.lasotinhhoa.local")),
}));

import { issueGuestReadingAccessLink, restoreGuestReadingAccess } from "@/app/guest-reading-access-actions";

const guest = {
  id: "guest-db-id",
  email: "test@checkout.lasotinhhoa.local",
  name: "Khách",
  role: "USER",
  coinBalance: 0,
};
const account = { ...guest, id: "account", email: "user@example.com" };

function recoveryForm(token: string) {
  const formData = new FormData();
  formData.set("token", token);
  return formData;
}

describe("guest reading recovery", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.getDb.mockReturnValue({
      session: { upsert: mocks.upsertSession, findUnique: mocks.findSession },
      paymentOrder: { findFirst: mocks.findPurchase },
    });
  });

  it("only issues for a guest with a verified paid FULL order", async () => {
    await expect(issueGuestReadingAccessLink()).resolves.toBeNull();
    mocks.getCurrentUser.mockResolvedValue(account);
    await expect(issueGuestReadingAccessLink()).resolves.toBeNull();
    expect(mocks.findPurchase).not.toHaveBeenCalled();

    mocks.getCurrentUser.mockResolvedValue(guest);
    await expect(issueGuestReadingAccessLink()).resolves.toBeNull();
    expect(mocks.findPurchase).toHaveBeenCalledWith({
      where: {
        userId: guest.id,
        status: "PAID",
        paidAt: { not: null },
        coins: 0,
        amountVnd: { gt: 0 },
        paymentLinkId: { not: null },
        NOT: { paymentLinkId: { startsWith: "demo-" } },
        OR: [
          { rawPayload: { path: ["directReading", "type"], equals: "FULL" } },
          { readingPackageSize: { in: [3, 6] } },
        ],
      },
      select: { id: true },
    });
    expect(mocks.upsertSession).not.toHaveBeenCalled();
  });

  it("rotates a single per-guest record while only storing a hash", async () => {
    mocks.getCurrentUser.mockResolvedValue(guest);
    mocks.findPurchase.mockResolvedValue({ id: "paid-order" });

    const first = await issueGuestReadingAccessLink();
    const second = await issueGuestReadingAccessLink();

    expect(first).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(second).not.toEqual(first);
    const digest = createHash("sha256").update(second!).digest("hex");
    const storedToken = `checkout_recovery_${digest}`;
    const [firstSaved, secondSaved] = mocks.upsertSession.mock.calls.map(([call]) => call);
    expect(firstSaved.where.id).toBe(secondSaved.where.id);
    expect(secondSaved.create).toEqual({
      id: secondSaved.where.id,
      userId: guest.id,
      token: storedToken,
      expiresAt: expect.any(Date),
    });
    expect(secondSaved.update).toEqual({ token: storedToken, expiresAt: secondSaved.create.expiresAt });
  });

  it("ignores malformed links and preserves any regular signed-in account", async () => {
    const token = "a".repeat(43);
    await expect(restoreGuestReadingAccess(recoveryForm("https://other.example/"))).resolves.toBe("invalid");
    mocks.getCurrentUser.mockResolvedValue(account);
    await expect(restoreGuestReadingAccess(recoveryForm(token))).resolves.toBe("active-account");
    expect(mocks.findSession).not.toHaveBeenCalled();
    expect(mocks.setSession).not.toHaveBeenCalled();
  });

  it("checks expiry, guest ownership and verified payment before restoring a reusable link", async () => {
    const token = "a".repeat(43);
    const expiresAt = new Date(Date.now() + 60_000);

    mocks.findSession.mockResolvedValueOnce({ expiresAt: new Date(0), user: guest });
    mocks.findSession.mockResolvedValueOnce({ expiresAt, user: account });
    mocks.findSession.mockResolvedValue({ expiresAt, user: guest });
    await expect(restoreGuestReadingAccess(recoveryForm(token))).resolves.toBe("invalid");
    await expect(restoreGuestReadingAccess(recoveryForm(token))).resolves.toBe("invalid");
    await expect(restoreGuestReadingAccess(recoveryForm(token))).resolves.toBe("invalid");
    expect(mocks.setSession).not.toHaveBeenCalled();

    mocks.findPurchase.mockResolvedValue({ id: "paid-order" });
    await expect(restoreGuestReadingAccess(recoveryForm(token))).resolves.toBe("restored");
    await expect(restoreGuestReadingAccess(recoveryForm(token))).resolves.toBe("restored");
    expect(mocks.setSession).toHaveBeenCalledTimes(2);
    expect(mocks.setSession).toHaveBeenCalledWith(guest);
    expect(mocks.findSession).toHaveBeenLastCalledWith({
      where: {
        token: `checkout_recovery_${createHash("sha256").update(token).digest("hex")}`,
      },
      select: { expiresAt: true, user: { select: { id: true, email: true, name: true, role: true, coinBalance: true } } },
    });
  });
});
