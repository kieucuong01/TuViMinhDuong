import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getChart: vi.fn(),
  getCurrentUser: vi.fn(),
  getFreeOverviewStatus: vi.fn(),
}));

vi.mock("next/server", () => ({
  NextResponse: {
    json: (body: unknown, init?: ResponseInit) => Response.json(body, init),
  },
}));

vi.mock("@/lib/data", () => ({
  getChart: mocks.getChart,
  getFreeOverviewStatus: mocks.getFreeOverviewStatus,
}));

vi.mock("@/lib/auth", () => ({
  getCurrentUser: mocks.getCurrentUser,
}));

const fullContent = `# Bản tổng quan lá số của bạn

Mở đầu cá nhân hóa.

## 1. Khí chất và cách ra quyết định

INSIGHT_MỘT

## 2. Công việc và nguồn lực

INSIGHT_HAI

## 3. Quan hệ và nhịp sống

SECRET_INSIGHT_BA

## 4. Vận hiện tại

SECRET_INSIGHT_BỐN`;

async function getOverview(chartId = "chart-1", query = "") {
  vi.resetModules();
  const { GET } = await import("./route");
  return GET(new Request(`http://test.local/api/charts/${chartId}/free-overview${query}`), {
    params: Promise.resolve({ id: chartId }),
  });
}

describe("free overview GET route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getCurrentUser.mockResolvedValue(null);
    mocks.getChart.mockResolvedValue({ id: "chart-1", userId: null, chart: { input: { fullName: "Test" } } });
    mocks.getFreeOverviewStatus.mockReturnValue({
      status: "ready",
      content: fullContent,
      source: "seed-rules",
      model: "interpretation-rules-v2",
      generatedAt: "2026-07-15T00:00:00.000Z",
      wordCount: 40,
      jobStatus: "completed",
    });
  });

  it("returns only the public progress fields for polling", async () => {
    mocks.getFreeOverviewStatus.mockReturnValue({
      status: "ready", source: "seed-rules", jobStatus: "processing", content: fullContent,
      completedBlocks: 2, totalBlocks: 5, nextBlockKey: "section_2",
    });

    const response = await getOverview("chart-1", "?view=progress");
    expect(await response.json()).toEqual({
      status: "ready", source: "seed-rules", jobStatus: "processing",
      completedBlocks: 2, totalBlocks: 5, nextBlockKey: "section_2",
    });
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(mocks.getCurrentUser).not.toHaveBeenCalled();
  });

  it("returns all four free insights to a guest", async () => {
    const response = await getOverview();
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.content).toContain("INSIGHT_MỘT");
    expect(body.content).toContain("INSIGHT_HAI");
    expect(body.content).toContain("SECRET_INSIGHT_BA");
    expect(body.content).toContain("SECRET_INSIGHT_BỐN");
    expect(body.source).toBe("seed-rules");
    expect(body.jobStatus).toBe("completed");
    expect(Object.keys(body).sort()).toEqual(["content", "generatedAt", "jobStatus", "model", "source", "status", "wordCount"]);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });

  it("allowlists fallback fields for a restricted viewer", async () => {
    mocks.getFreeOverviewStatus.mockReturnValue({
      status: "fallback",
      content: "Fallback content.",
      source: "seed-rules",
      wordCount: 2,
      jobStatus: "failed",
      error: "internal-only",
    });

    const response = await getOverview();
    const body = await response.json();

    expect(body).toEqual({
      status: "fallback",
      content: "Fallback content.",
      source: "seed-rules",
      wordCount: expect.any(Number),
      jobStatus: "failed",
    });
    expect(body).not.toHaveProperty("error");
  });

  it("returns all four insights to the chart owner", async () => {
    mocks.getCurrentUser.mockResolvedValue({ id: "user-1", role: "USER" });
    mocks.getChart.mockResolvedValue({ id: "chart-1", userId: "user-1", chart: { input: { fullName: "Test" } } });

    const response = await getOverview();
    const body = await response.json();

    expect(body.content).toContain("SECRET_INSIGHT_BA");
    expect(body.content).toContain("SECRET_INSIGHT_BỐN");
  });

  it("keeps all four free insights visible to a signed-in non-owner", async () => {
    mocks.getCurrentUser.mockResolvedValue({ id: "user-1", role: "USER" });

    const response = await getOverview();
    const body = await response.json();

    expect(body.content).toContain("INSIGHT_HAI");
    expect(body.content).toContain("SECRET_INSIGHT_BA");
    expect(body.content).toContain("SECRET_INSIGHT_BỐN");
  });

  it("returns all four insights to an admin even when the chart has another owner", async () => {
    mocks.getCurrentUser.mockResolvedValue({ id: "admin-1", role: "ADMIN" });
    mocks.getChart.mockResolvedValue({ id: "chart-1", userId: "user-2", chart: { input: { fullName: "Test" } } });

    const response = await getOverview();
    const body = await response.json();

    expect(body.content).toContain("SECRET_INSIGHT_BA");
    expect(body.content).toContain("SECRET_");
  });

  it("keeps readable legacy content visible when old section markers are missing", async () => {
    mocks.getFreeOverviewStatus.mockReturnValue({
      status: "ready",
      content: "NỘI_DUNG_KHÔNG_CÓ_RANH_GIỚI",
      source: "seed-rules",
      model: "interpretation-rules-v2",
      generatedAt: "2026-07-15T00:00:00.000Z",
      wordCount: 4,
      jobStatus: "completed",
    });

    const response = await getOverview();
    const body = await response.json();

    expect(body.content).toBe("NỘI_DUNG_KHÔNG_CÓ_RANH_GIỚI");
  });

  it("returns 404 when the chart does not exist", async () => {
    mocks.getChart.mockResolvedValue(null);

    const response = await getOverview("missing");

    expect(response.status).toBe(404);
  });
});
