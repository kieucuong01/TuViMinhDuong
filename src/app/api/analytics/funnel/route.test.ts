import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getCurrentUser: vi.fn(),
  recordFunnelEventBestEffort: vi.fn(),
  checkRateLimit: vi.fn(),
  rateLimitKeyFromHeaders: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ getCurrentUser: mocks.getCurrentUser }));
vi.mock("@/lib/funnel-events", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/funnel-events")>()),
  recordFunnelEventBestEffort: mocks.recordFunnelEventBestEffort,
}));
vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: mocks.checkRateLimit,
  rateLimitKeyFromHeaders: mocks.rateLimitKeyFromHeaders,
}));

import { POST } from "./route";

const body = {
  name: "tool_view",
  eventId: "119fc7f3-d19c-73c0-946d-cd7a275f8906",
  anonymousSessionId: "019fc7f3-d19c-73c0-946d-cd7a275f8906",
  source: "ai",
  landingClass: "wealth_tool",
  tool: "wealth",
  placement: "wealth_landing_form",
};

function request(value: unknown = body, headers?: Record<string, string>) {
  return new Request("https://lasotinhhoa.vn/api/analytics/funnel", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://lasotinhhoa.vn", ...headers },
    body: JSON.stringify(value),
  });
}

describe("POST /api/analytics/funnel", () => {
  beforeEach(() => {
    mocks.getCurrentUser.mockReset().mockResolvedValue(null);
    mocks.recordFunnelEventBestEffort.mockReset().mockResolvedValue({ id: "event-1" });
    mocks.checkRateLimit.mockReset().mockReturnValue({ rateLimited: false, remaining: 59, resetAt: new Date() });
    mocks.rateLimitKeyFromHeaders.mockReset().mockReturnValue("analytics:funnel:203.0.113.10");
  });

  it("classifies a premium offer impression from the request device", async () => {
    const offer = { ...body, name: "full_offer_view", tool: "full_reading", placement: "free_overview_sample" };
    const response = await POST(request(offer, { "sec-ch-ua-mobile": "?1" }));
    expect(response.status).toBe(202);
    expect(mocks.recordFunnelEventBestEffort).toHaveBeenCalledWith(expect.objectContaining({
      name: "full_offer_view", tool: "full_reading", resultBand: "mobile", placement: "free_overview_sample",
    }));
    expect((await POST(request({ ...offer, resultBand: "desktop" }))).status).toBe(400);
    expect((await POST(request({ ...offer, name: "paid" }))).status).toBe(400);
  });

  it("accepts an eligible chart and contextual button, and bounds voluntary feedback to one reason per session", async () => {
    const start = { ...body, tool: "full_reading", name: "full_offer_ready", placement: "chart_result" };
    expect((await POST(request(start))).status).toBe(202);
    expect((await POST(request({ ...start, name: "full_offer_click", placement: "free_overview_topic" }))).status).toBe(202);
    expect((await POST(request({ ...start, placement: "unknown" }))).status).toBe(400);
    const feedback = { ...start, name: "full_offer_feedback", placement: "free_overview_sample", resultBand: "price" };
    expect((await POST(request(feedback))).status).toBe(202);
    expect(mocks.recordFunnelEventBestEffort).toHaveBeenLastCalledWith(expect.objectContaining({
      resultBand: "price", dedupeKey: `offer-feedback:${body.anonymousSessionId}`,
    }));
    expect((await POST(request({ ...feedback, resultBand: "arbitrary_text" }))).status).toBe(400);
    expect((await POST(request({ ...feedback, tool: "chart" }))).status).toBe(400);
    expect((await POST(request({ ...feedback, name: "full_offer_click" }))).status).toBe(400);
  });

  it("binds identity on the server and accepts a privacy-safe early stage", async () => {
    mocks.getCurrentUser.mockResolvedValue({ id: "user-1", role: "USER" });

    const response = await POST(request());

    expect(response.status).toBe(202);
    expect(mocks.recordFunnelEventBestEffort).toHaveBeenCalledWith({
      name: "tool_view",
      anonymousSessionId: body.anonymousSessionId,
      userId: "user-1",
      source: "ai",
      landingClass: "wealth_tool",
      tool: "wealth",
      placement: "wealth_landing_form",
      resultBand: undefined,
      dedupeKey: `client:${body.anonymousSessionId}:${body.eventId}`,
    });
  });

  it.each([
    { ...body, email: "person@example.com" },
    { ...body, chartId: "chart-1" },
    { ...body, name: "paid" },
    { ...body, landingPath: "/private?birth=1990" },
    { ...body, name: "quan_open", placement: "private_payload" },
    { ...body, name: "quan_open", placement: "facebook", resultBand: "full_user_agent" },
    { name: "quan_step", eventId: body.eventId, anonymousSessionId: body.anonymousSessionId, placement: "question_send", question: "private" },
    { name: "quan_step", eventId: body.eventId, anonymousSessionId: body.anonymousSessionId, placement: "birth_details" },
  ])("rejects forbidden or trusted-only input %#", async (value) => {
    const response = await POST(request(value));

    expect(response.status).toBe(400);
    expect(mocks.recordFunnelEventBestEffort).not.toHaveBeenCalled();
  });

  it("records only the allowed anonymous game step and deduplicates repeat actions", async () => {
    const step = { name: "quan_step", eventId: body.eventId, anonymousSessionId: body.anonymousSessionId, placement: "question_send" };
    const response = await POST(request(step));
    expect(response.status).toBe(202);
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(mocks.getCurrentUser).not.toHaveBeenCalled();
    expect(mocks.recordFunnelEventBestEffort).toHaveBeenCalledWith(expect.objectContaining({
      name: "quan_step", placement: "question_send", userId: undefined,
      dedupeKey: expect.stringMatching(/^quan-step:[\w-]+:\d{4}-\d{2}-\d{2}:question_send$/),
    }));
  });

  it("deduplicates game openings by Vietnam day without storing an account or changing the funnel cookie", async () => {
    vi.useFakeTimers();
    try {
      const opening = { ...body, name: "quan_open", placement: "facebook", resultBand: "mobile" };
      const before = new Date("2026-11-12T16:59:59.000Z");
      const after = new Date("2026-11-12T17:00:00.000Z");
      vi.setSystemTime(before);
      const response = await POST(request(opening));
      expect(response.status).toBe(202);
      expect(response.headers.get("set-cookie")).toBeNull();
      await POST(request({ ...opening, eventId: "219fc7f3-d19c-73c0-946d-cd7a275f8906" }));
      vi.setSystemTime(after);
      await POST(request(opening));
      const keys = mocks.recordFunnelEventBestEffort.mock.calls.map(([event]) => event.dedupeKey);
      expect(keys).toEqual(["2026-11-12", "2026-11-12", "2026-11-13"].map(day => `quan-open:${body.anonymousSessionId}:${day}`));
      expect(mocks.getCurrentUser).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); }
  });

  it("accepts same public origin when Next.js sees the internal proxy URL", async () => {
    const proxied = new Request("http://127.0.0.1:4100/api/analytics/funnel", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "https://lasotinhhoa.vn",
        "x-forwarded-host": "lasotinhhoa.vn",
        "x-forwarded-proto": "https",
      },
      body: JSON.stringify(body),
    });

    const response = await POST(proxied);

    expect(response.status).toBe(202);
    expect(mocks.recordFunnelEventBestEffort).toHaveBeenCalled();
  });

  it("rejects explicit cross-origin requests", async () => {
    const response = await POST(request(body, { origin: "https://evil.example" }));

    expect(response.status).toBe(403);
  });

  it("rate limits abusive clients", async () => {
    mocks.checkRateLimit.mockReturnValue({ rateLimited: true, remaining: 0, resetAt: new Date() });

    const response = await POST(request());

    expect(response.status).toBe(429);
    expect(mocks.recordFunnelEventBestEffort).not.toHaveBeenCalled();
  });

  it("does not block the product when the best-effort sink is unavailable", async () => {
    mocks.recordFunnelEventBestEffort.mockResolvedValue(null);

    const response = await POST(request());

    expect(response.status).toBe(202);
    await expect(response.json()).resolves.toEqual({ accepted: true });
  });
});
