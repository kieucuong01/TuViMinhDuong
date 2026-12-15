import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signPayOSData, verifyPayOSWebhook } from "@/lib/payos";

vi.mock("server-only", () => ({}));

const checksumKey = "payos-synthetic-checksum-key";

function signCanonicalQuery(query: string) {
  return createHmac("sha256", checksumKey).update(query).digest("hex");
}

beforeEach(() => vi.stubEnv("PAYOS_CHECKSUM_KEY", checksumKey));
afterEach(() => vi.unstubAllEnvs());

describe("PayOS webhook signature", () => {
  it("normalizes empty optional fields using the documented format", () => {
    const data = {
      orderCode: 123,
      description: "Thành công",
      virtualAccountNumber: "undefined",
      counterAccountNumber: "null",
      counterAccountName: null,
      counterAccountBankId: undefined,
      amount: 3000,
    };
    const signature = signCanonicalQuery(
      "amount=3000&counterAccountName=&counterAccountNumber=&description=Thành công&orderCode=123&virtualAccountNumber=",
    );

    expect(verifyPayOSWebhook(data, signature)).toBe(true);
    expect(verifyPayOSWebhook({ ...data, amount: 4000 }, signature)).toBe(false);
  });

  it("sorts array item keys for JSON signing and preserves the order of the items", () => {
    const items = [{ reference: "second", amount: 2000 }, { reference: "first", amount: 1000 }];
    const signature = signCanonicalQuery(
      'items=[{"amount":2000,"reference":"second"},{"amount":1000,"reference":"first"}]&orderCode=123',
    );

    expect(verifyPayOSWebhook({ orderCode: 123, items }, signature)).toBe(true);
    expect(verifyPayOSWebhook({ orderCode: 123, items: [...items].reverse() }, signature)).toBe(false);
  });

  it("rejects missing or malformed signatures", () => {
    const data = { orderCode: 123 };

    expect(verifyPayOSWebhook(data)).toBe(false);
    expect(verifyPayOSWebhook(data, "f".repeat(63))).toBe(false);
    expect(verifyPayOSWebhook(data, "g".repeat(64))).toBe(false);
  });

  it("requires a configured checksum key for inbound verification", () => {
    vi.stubEnv("PAYOS_CHECKSUM_KEY", undefined);
    const data = { orderCode: 123 };

    expect(verifyPayOSWebhook(data, signPayOSData(data))).toBe(false);
  });
});

it("preserves the outbound PayOS checkout signature", () => {
  const data = {
    orderCode: 123,
    returnUrl: "https://example.test/?status=success&orderCode=123",
    description: "Lá số tinh hoa",
    amount: 3000,
    cancelUrl: "https://example.test/?status=cancelled&orderCode=123",
  };
  const signature = signCanonicalQuery(
    "amount=3000&cancelUrl=https://example.test/?status=cancelled&orderCode=123&description=Lá số tinh hoa&orderCode=123&returnUrl=https://example.test/?status=success&orderCode=123",
  );

  expect(signPayOSData(data)).toBe(signature);
});
