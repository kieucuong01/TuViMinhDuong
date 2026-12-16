import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { PremiumReadingCta } from "@/components/premium-reading-cta";

vi.mock("@/app/actions", () => ({
  checkoutFullReadingAction: vi.fn(),
}));
vi.mock("@/app/full-reading-package-actions", () => ({
  useFullReadingPackageAction: vi.fn(),
}));

const props = {
  chartId: "chart-1",
  fullName: "Nguyễn Minh Anh",
  requiresCheckoutEmail: false,
  canPay: true,
};

describe("premium reading package checkout", () => {
  it("lists three package amounts and tracks a single PayOS checkout", () => {
    const html = renderToStaticMarkup(createElement(PremiumReadingCta, props));
    expect(html.match(/name="packageKey"/g)).toHaveLength(3);
    expect(html).toMatch(/checked=""[^>]*value="personal"|value="personal"[^>]*checked=""/);
    for (const [slots, price] of [[1, "199.000"], [3, "499.000"], [6, "799.000"]]) {
      expect(html).toContain(`${slots} người`);
      expect(html).toContain(price);
    }
    expect(html).toContain("Thanh toán một lần");
    expect(html.match(/data-ad-event="begin_checkout"/g)).toHaveLength(1);
    expect(html).toContain('data-ad-method="payos"');
    expect(html).toContain('name="funnel_session_id"');
    expect(html).not.toContain('name="email"');
    expect(html).not.toContain(" xu");
  });

  it("asks a guest for email when buying one reading", () => {
    const html = renderToStaticMarkup(createElement(PremiumReadingCta, {
      ...props,
      requiresCheckoutEmail: true,
    }));
    expect(html).toContain('name="email"');
    expect(html).toContain('type="email"');
    expect(html).toContain("Email giúp bạn tìm lại đơn");
    expect(html).toContain("Thanh toán bằng mã QR qua PayOS");
  });

  it("uses the same guest email field for a prepaid group package without login", () => {
    const html = renderToStaticMarkup(createElement(PremiumReadingCta, {
      ...props,
      requiresCheckoutEmail: true,
      initialPackageKey: "family",
    }));
    expect(html).toMatch(/checked=""[^>]*value="family"|value="family"[^>]*checked=""/);
    expect(html).toContain('name="email"');
    expect(html).toContain('data-ad-event="begin_checkout"');
    expect(html).toContain("Lá số của tôi");
    expect(html).toContain("Không cần đăng nhập");
    expect(html).not.toContain("/dang-nhap");
  });

  it("lets the account use one remaining reading without a checkout even if payments are paused", () => {
    const html = renderToStaticMarkup(createElement(PremiumReadingCta, {
      ...props,
      canPay: false,
      remaining: 2,
    }));
    expect(html).toContain("2 lượt luận giải");
    expect(html).toContain("Dùng 1 lượt cho lá số này");
    expect(html).toContain('name="chartId"');
    expect(html).not.toContain("199.000");
    expect(html).not.toContain('data-ad-event="begin_checkout"');
  });

  it("focuses the heading when the popover opens and keeps a 44px close target", () => {
    const html = renderToStaticMarkup(createElement(PremiumReadingCta, props));
    const css = readFileSync(fileURLToPath(new URL("../app/globals.css", import.meta.url)), "utf8");
    expect(html).toContain('tabindex="-1"');
    expect(html).toContain('popover="auto"');
    expect(css).toMatch(/\.premium-confirm-close\s*\{[^}]*min-width:\s*44px;[^}]*min-height:\s*44px;/s);
  });
});
