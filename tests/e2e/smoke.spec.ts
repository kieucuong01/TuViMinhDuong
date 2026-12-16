import { expect, test } from "@playwright/test";
import { adminCredentials, createSmokeChart, loginAsAdmin } from "./helpers";

test.describe("core smoke flows", () => {
  test("guest can create a free chart and read the basic result", async ({ page, isMobile }) => {
    await createSmokeChart(page);

    await expect(page.getByTestId("free-reading-panel")).toBeVisible();
    await expect(page.getByTestId("chart-action-panel")).toBeVisible();
    await expect(page.getByTestId("premium-reading-cta-bottom")).toBeVisible();

    const board = page.locator(".chart-board");
    const boardToggle = page.getByRole("button", { name: "Xem bàn lá số 12 cung" });
    await expect(board).toHaveCount(1);
    if (isMobile) {
      await expect(board).toBeHidden();
      await boardToggle.click();
      await expect(board).toBeVisible();
      await page.getByRole("button", { name: "Thu gọn bàn lá số" }).click();
      await expect(board).toBeHidden();
    } else {
      await expect(board).toBeVisible();
      await expect(boardToggle).toBeHidden();
    }
  });

  test("guest keeps the funnel session, can give feedback and open checkout from a free topic", async ({ page }) => {
    const events: { name: string; placement: string; resultBand?: string; anonymousSessionId: string }[] = [];
    // Capture outgoing events in isolation. The demo checkout below exercises the real endpoint.
    await page.route("**/api/analytics/funnel", route => {
      events.push(route.request().postDataJSON());
      return route.fulfill({ status: 202, json: { accepted: true } });
    });
    await page.goto("/");
    await expect.poll(() => events.find(event => event.name === "landing")).toBeDefined();
    const sessionId = events.find(event => event.name === "landing")!.anonymousSessionId;
    await expect(page.locator('[name="funnel_session_id"]').first()).toHaveValue(sessionId);
    await createSmokeChart(page);
    await expect.poll(() => events.some(event => event.name === "full_offer_ready" && event.anonymousSessionId === sessionId)).toBe(true);
    await page.getByText("Bạn còn phân vân điều gì?").click();
    await page.getByRole("button", { name: "Giá cao hơn dự tính" }).click();
    await expect.poll(() => events.some(event => event.name === "full_offer_feedback" && event.resultBand === "price")).toBe(true);
    await page.locator('#luan-tinh-duyen [data-cta-location="free_overview_topic"]').click();
    await expect(page.getByTestId("premium-reading-confirm-modal")).toBeVisible();
    await expect.poll(() => events.some(event => event.name === "full_offer_click" && event.placement === "free_overview_topic")).toBe(true);
    expect(events.some(event => ["full_checkout_submit", "paid"].includes(event.name))).toBe(false);
  });

  test("guest can enter a checkout email and open the local demo reading", async ({ page }) => {
    const purchaseSteps: string[] = [];
    page.on("response", response => {
      if (new URL(response.url()).pathname !== "/api/analytics/funnel" || response.status() !== 202) return;
      const event = response.request().postDataJSON();
      if (event.tool === "full_reading" && event.placement !== "report_outline") purchaseSteps.push(event.name);
    });
    const { id } = await createSmokeChart(page, `Guest Checkout ${Date.now()}`);

    await expect.poll(() => purchaseSteps).toContain("full_offer_ready");
    const readSample = page.getByRole("link", { name: "Đọc thử bản chuyên sâu" });
    await expect(readSample).toBeInViewport();
    await readSample.click();
    await expect(page).toHaveURL(/#doc-thu-ban-chuyen-sau$/);
    const preview = page.getByRole("region", { name: "Đọc thử bản luận giải chuyên sâu" });
    await expect(preview.getByRole("heading", { level: 2 })).toBeInViewport();
    const premiumCta = preview.getByRole("button", { name: /199\.000/ });
    await expect(preview.getByText("Căn cứ từ lá số")).toBeVisible();
    await expect(preview.getByText(/Mua và xem không cần đăng nhập/)).toBeVisible();
    await expect(preview.getByText("3 câu hỏi với Cố vấn AI")).toBeVisible();
    await expect(page.locator(".assistant-fab")).toHaveCount(0);
    await expect(premiumCta).toBeVisible();
    await premiumCta.scrollIntoViewIfNeeded();
    await expect.poll(() => purchaseSteps).toContain("full_offer_view");
    await premiumCta.click();

    const modal = page.getByTestId("premium-reading-confirm-modal");
    const payButton = modal.getByTestId("premium-reading-confirm-submit");
    await expect(modal).toBeVisible();
    await expect(payButton).toBeInViewport({ ratio: 1 });
    await expect.poll(() => purchaseSteps).toEqual(expect.arrayContaining(["full_offer_click", "full_checkout_open"]));
    await modal.getByRole("radio", { name: /Gia đình/ }).check();
    await expect(modal.getByText(/2 lượt còn lại/)).toBeVisible();
    await expect(payButton).toHaveText(/499\.000/);
    await modal.getByRole("radio", { name: /Nhóm/ }).check();
    await expect(modal.getByText(/5 lượt còn lại/)).toBeVisible();
    await expect(payButton).toHaveText(/799\.000/);
    await expect(modal.getByRole("textbox", { name: /Email giao dịch/ })).toBeVisible();
    await modal.getByRole("radio", { name: /Cá nhân/ }).check();
    await expect(payButton).toHaveText(/199\.000/);
    await modal.getByRole("textbox", { name: /Email giao dịch/ }).fill(`guest-${Date.now()}@example.com`);
    await payButton.click();

    await expect.poll(() => purchaseSteps).toContain("full_checkout_submit");
    await expect(page).toHaveURL(new RegExp(`/la-so/${id}/nang-cao\\?.*status=demo-paid`), { timeout: 45_000 });
    await expect(page.getByTestId("advanced-reading-page")).toBeVisible();
  });

  test("normal user can open the direct local demo checkout", async ({ page }) => {
    await page.goto("/dang-nhap?next=/");
    await page.getByTestId("login-email").fill(`smoke-user-${Date.now()}@example.com`);
    await page.getByTestId("login-password").fill("Viplatui1");
    await page.getByTestId("login-form").locator("button[type=submit]").click();
    await page.waitForURL((url) => url.pathname === "/", { timeout: 20_000 });

    const { id } = await createSmokeChart(page, `Direct Checkout ${Date.now()}`);

    const premiumCta = page.getByTestId("premium-reading-cta-bottom");
    await expect(premiumCta).toBeVisible();
    await premiumCta.click();

    await expect(page.getByTestId("premium-reading-confirm-modal")).toBeVisible();
    await page.getByTestId("premium-reading-confirm-submit").click();

    await expect(page).toHaveURL(new RegExp(`/la-so/${id}/nang-cao\\?.*status=demo-paid`));
    await expect(page.getByTestId("advanced-reading-page")).toBeVisible();
  });

  test("date view updates date and birth year inputs", async ({ page }) => {
    await page.goto("/xem-ngay");
    await expect(page.getByTestId("date-view")).toBeVisible();

    const initialDate = await page.getByTestId("date-input").inputValue();
    await page.getByTestId("date-next-button").click();
    await page.getByTestId("birth-year-input").fill("1994");

    await expect(page.getByTestId("date-input")).not.toHaveValue(initialDate);
    await expect(page.getByTestId("birth-year-input")).toHaveValue("1994");
    await expect(page.getByTestId("date-view").getByText("Theo việc cần làm").first()).toBeVisible();
  });

  test("evergreen article renders metadata scripts and FAQ content", async ({ page }) => {
    await page.goto("/kien-thuc-tu-vi/gio-sinh-trong-tu-vi");

    await expect(page.getByRole("heading", { level: 1, name: /Giờ sinh trong tử vi/i })).toBeVisible();
    await expect(page.locator("#article-jsonld")).toHaveCount(1);
    await expect(page.locator("#breadcrumb-jsonld")).toHaveCount(1);
    await expect(page.locator("#faq-jsonld")).toHaveCount(1);
    await expect(page.getByRole("heading", { name: /Câu hỏi thường gặp/i })).toBeVisible();
  });

  test("admin can log in and open the dashboard", async ({ page }) => {
    const { email, password } = adminCredentials();
    test.skip(!email || !password, "Set PLAYWRIGHT_ADMIN_EMAIL and PLAYWRIGHT_ADMIN_PASSWORD to run admin smoke.");

    await loginAsAdmin(page);
    await expect(page.locator(".admin-shell-bar")).toHaveCSS("display", "grid");
  });

  test("admin can unlock and view a full reading without buying coins", async ({ page }) => {
    const { email, password } = adminCredentials();
    test.skip(!email || !password, "Set PLAYWRIGHT_ADMIN_EMAIL and PLAYWRIGHT_ADMIN_PASSWORD to run admin smoke.");

    await loginAsAdmin(page);
    const { id } = await createSmokeChart(page, `Admin Full ${Date.now()}`);

    await page.getByTestId("premium-reading-cta-bottom").click();
    await expect(page.getByTestId("premium-reading-confirm-modal")).toBeVisible();
    await page.getByTestId("premium-reading-confirm-submit").click();

    await expect(page).toHaveURL(new RegExp(`/la-so/${id}/nang-cao\\?`), { timeout: 45_000 });
    await expect(page.getByTestId("advanced-reading-page")).toBeVisible();
    await expect(page.getByTestId("advanced-reading-summary")).toBeVisible();
    await expect(page.getByTestId("advanced-reading-panel").or(page.getByTestId("full-reading-job-pending"))).toBeVisible();
    await expect(page.getByTestId("advanced-reading-panel")).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId("advanced-reading-toc")).toBeVisible();
    await expect(page.getByTestId("advanced-reading-toc").getByRole("link")).toHaveCount(9);
    await page.getByRole("link", { name: "Cách bạn kiếm, giữ và dùng tiền", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Cách bạn kiếm, giữ và dùng tiền", exact: true })).toBeFocused();
  });

  test("admin can create an article and the public page renders it", async ({ page }) => {
    const { email, password } = adminCredentials();
    test.skip(!email || !password, "Set PLAYWRIGHT_ADMIN_EMAIL and PLAYWRIGHT_ADMIN_PASSWORD to run admin smoke.");

    await loginAsAdmin(page);
    const suffix = Date.now();
    const title = `Smoke SEO Article ${suffix}`;
    const slug = `smoke-seo-article-${suffix}`;

    await page.getByTestId("admin-article-title").fill(title);
    await page.getByTestId("admin-article-slug").fill(slug);
    await page.getByTestId("admin-article-excerpt").fill("Bài smoke test kiểm tra luồng CMS và trang public đọc được sau khi admin lưu nội dung.");
    await page.getByTestId("admin-article-focus-keyword").fill("smoke tử vi");
    await page.getByTestId("admin-article-meta-title").fill(`${title} | Lá số tinh hoa`);
    await page.getByTestId("admin-article-meta-description").fill("Smoke test cho CMS Lá số tinh hoa, đảm bảo bài viết public render sau khi lưu từ admin.");
    await page.getByTestId("admin-article-canonical").fill(`/kien-thuc-tu-vi/${slug}`);
    await page.getByTestId("admin-article-cover-image").fill("/articles/la-so-12-cung.svg");
    await page.getByTestId("admin-article-cover-alt").fill("Minh họa lá số tử vi cho bài smoke test");
    await page.getByTestId("admin-article-content").fill(`# ${title}

Đây là bài viết smoke test dùng để kiểm tra CMS hoạt động ổn định.

## Vì sao cần smoke test CMS

Admin cần lưu được bài viết, chấm SEO cơ bản và xuất bản ra trang kiến thức tử vi.

## Liên kết nội bộ

Người đọc có thể quay về [lập lá số miễn phí](/#lap-la-so) hoặc xem thêm mục [xem ngày](/xem-ngay).`);
    await page.getByTestId("admin-article-submit").click();

    await expect(page).toHaveURL(new RegExp(`\\/admin\\?saved=${slug}`));
    await page.goto(`/kien-thuc-tu-vi/${slug}`);
    await expect(page.getByRole("heading", { name: title })).toBeVisible();
    await expect(page.getByText("Vì sao cần smoke test CMS")).toBeVisible();
    await expect(page.locator("#article-jsonld")).toHaveCount(1);
  });
});
