import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  FREE_OVERVIEW_MAX_WORDS,
  FREE_OVERVIEW_MIN_WORDS,
  FREE_OVERVIEW_TEMPLATE_MAX_WORDS,
  FREE_OVERVIEW_TEMPLATE_MIN_WORDS,
  FREE_OVERVIEW_VERSION,
  PAID_FULL_WORD_TARGET,
  PAID_READING_CHAPTER_MAX_TOKENS,
  type PaidReadingChapter,
  type PaidReadingGenerationProgress,
  buildPaidActionPlanContext,
  assembleFreeOverviewContent,
  buildInstantFreeOverview,
  generateFreeOverview,
  generateFreeOverviewBlock,
  generateReading,
  generateReadingWithProgress,
  getDeepReadingSummary,
  isCompleteFreeOverview,
  isCompleteFreeOverviewBlock,
  isDisplayableFreeOverview,
  isCompletePaidChapter,
  paidReadingChapterPrompt,
  paidReadingChapters,
  paidReadingMaxTokens,
  refreshLegacyPaidReading,
  runReadingChapterTasks,
  splitFreeOverviewBlocks,
} from "@/lib/ai";
import { generateTuViChart } from "@/lib/chart";
import { countVisibleMarkdownWords } from "@/lib/free-overview-presentation";
import { normalizePaidReading } from "@/lib/paid-reading-presentation";

const llmRouterMocks = vi.hoisted(() => ({
  generateWithLlmRouter: vi.fn(),
  hasExternalLlmProvider: vi.fn(() => false),
}));

vi.mock("@/lib/llm-router", () => ({
  generateWithLlmRouter: llmRouterMocks.generateWithLlmRouter,
  hasExternalLlmProvider: llmRouterMocks.hasExternalLlmProvider,
}));

const oldDeepSeekKey = process.env.DEEPSEEK_API_KEY;
const oldDeepSeekKeys = process.env.DEEPSEEK_API_KEYS;
const oldGroqKey = process.env.GROQ_API_KEY;
const oldGroqKeys = process.env.GROQ_API_KEYS;

function clearProviderEnv() {
  delete process.env.DEEPSEEK_API_KEY;
  delete process.env.DEEPSEEK_API_KEYS;
  delete process.env.GROQ_API_KEY;
  delete process.env.GROQ_API_KEYS;
}

function restore(name: string, value: string | undefined) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

function sampleChart(gender: "male" | "female" = "female") {
  return generateTuViChart({
    fullName: gender === "female" ? "Nguyễn Minh Anh" : "Kiều Tấn Cường",
    gender,
    calendarType: "solar",
    day: 19,
    month: 5,
    year: gender === "female" ? 1990 : 1968,
    birthHour: 8,
    viewYear: 2026,
    timezone: "Asia/Bangkok",
  });
}

function youngSampleChart() {
  return generateTuViChart({
    fullName: "Nguyễn Hồ Bảo Linh",
    gender: "female",
    calendarType: "solar",
    day: 12,
    month: 8,
    year: 2008,
    birthHour: 7,
    birthMinute: 0,
    viewYear: 2026,
    timezone: "Asia/Bangkok",
  });
}

function completeGeneratedChapter(chapter: PaidReadingChapter, marker: string, chart?: ReturnType<typeof sampleChart>) {
  const paragraphs = Array.from({ length: 6 }, (_, paragraph) =>
    Array.from({ length: 120 }, (_, index) => `${marker}-word-${paragraph}-${index}`).join(" "),
  ).join("\n\n");
  const monthLines =
    chapter.key === "yearly-months"
      ? Array.from({ length: 12 }, (_, index) => `### Tháng ${index + 1}: Ưu tiên việc rõ ràng.\n\nKiểm tra trước khi quyết định.`).join("\n")
      : "";

  if (chart && chapter.key !== "action-plan") {
    const anchors: Record<string, string> = { career: "Quan Lộc", money: "Tài Bạch", relationship: "Phu Thê", health: "Tật Ách" };
    const primary = chart.palaces.find((palace) => palace.name === (anchors[chapter.key] || "Mệnh"))!;
    const opposite = chart.palaces.find((palace) => palace.index === (primary.index + 6) % 12)!;
    const yearly = chart.palaces.find((palace) => palace.yearlyStars.length)!;
    const supporting = chapter.key === "yearly-months"
      ? `- Cung ${yearly.name}, lưu niên: ${yearly.yearlyStars[0]} — Đối chiếu sao lưu.`
      : `- Cung ${opposite.name}, lá số gốc: ${opposite.mainStars[0]} — Đối chiếu cung liên quan.`;
    return [`# ${chapter.title}`, paragraphs, monthLines,
      `## Căn cứ từ lá số\n- Cung ${primary.name}, lá số gốc: ${primary.mainStars[0]} — Nhận định chính.\n${supporting}`,
    ].filter(Boolean).join("\n\n");
  }

  const sections = chapter.requiredSections.map((section) => `## ${section}\n**${marker}** Kết luận bám lá số.`).join("\n\n");

  return [`# ${chapter.title}`, paragraphs, monthLines, sections].filter(Boolean).join("\n\n");
}

beforeEach(() => {
  vi.stubEnv("PLAYWRIGHT_DISABLE_LLM", "0");
  llmRouterMocks.generateWithLlmRouter.mockReset();
  llmRouterMocks.hasExternalLlmProvider.mockReset();
  llmRouterMocks.hasExternalLlmProvider.mockReturnValue(false);
});

afterEach(() => {
  vi.unstubAllEnvs();
  restore("DEEPSEEK_API_KEY", oldDeepSeekKey);
  restore("DEEPSEEK_API_KEYS", oldDeepSeekKeys);
  restore("GROQ_API_KEY", oldGroqKey);
  restore("GROQ_API_KEYS", oldGroqKeys);
});

describe("AI reading format", () => {
  it("runs paid reading chapter jobs with a bounded parallelism limit while preserving result order", async () => {
    let active = 0;
    let maxActive = 0;
    const completionOrder: number[] = [];

    const result = await runReadingChapterTasks([0, 1, 2, 3, 4, 5, 6, 7], 3, async (value) => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 10 - value));
      completionOrder.push(value);
      active -= 1;
      return `chapter-${value}`;
    });

    expect(maxActive).toBeLessThanOrEqual(3);
    expect(completionOrder).not.toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(result).toEqual(["chapter-0", "chapter-1", "chapter-2", "chapter-3", "chapter-4", "chapter-5", "chapter-6", "chapter-7"]);
  });

  it("falls back only the failed full-reading chapter after the escalated retry also fails", async () => {
    clearProviderEnv();
    llmRouterMocks.hasExternalLlmProvider.mockReturnValue(true);

    const chart = sampleChart();
    const chapters = paidReadingChapters(chart, "FULL");
    const failedChapter = chapters[4];
    const progressSnapshots: PaidReadingGenerationProgress[] = [];
    let active = 0;
    let maxActive = 0;

    llmRouterMocks.generateWithLlmRouter.mockImplementation(async ({ prompt }: { prompt: string }) => {
      const chapter = chapters.find((item) => prompt.includes(`Hãy viết chương ${item.title} (`));
      if (!chapter) throw new Error("Unknown chapter prompt");

      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, chapter.key === failedChapter.key ? 5 : 15));
      active -= 1;

      if (chapter.key === failedChapter.key) throw new Error("chapter format exploded");
      return {
        text: completeGeneratedChapter(chapter, `generated-${chapter.key}`, chart),
        model: `mock-${chapter.key}`,
        provider: "groq",
      };
    });

    const result = await generateReadingWithProgress(chart, "FULL", "all", (progress) => {
      progressSnapshots.push(progress);
    });
    const promptMeta = JSON.parse(result.prompt);
    const failedChapterMeta = promptMeta.chapters.find((chapter: { key: string }) => chapter.key === failedChapter.key);
    const successfulChapterMeta = promptMeta.chapters.find((chapter: { key: string }) => chapter.key === chapters[0].key);

    expect(maxActive).toBeLessThanOrEqual(3);
    expect(llmRouterMocks.generateWithLlmRouter).toHaveBeenCalledTimes(10);
    expect(result.content).toContain(`generated-${chapters[0].key}`);
    expect(result.content).toContain(`# ${failedChapter.title}`);
    expect(result.content).not.toContain(`generated-${failedChapter.key}`);
    expect(failedChapterMeta).toMatchObject({ key: failedChapter.key, formatGuarded: true });
    expect(String(failedChapterMeta.model)).toContain("template-fallback");
    expect(successfulChapterMeta).toMatchObject({ key: chapters[0].key, formatGuarded: false });
    expect(promptMeta).not.toHaveProperty("modelPolicy");
    expect(progressSnapshots).toHaveLength(9);
    expect(progressSnapshots.at(-1)?.completedChapters).toHaveLength(9);
  });

  it("routes paid chapters only through the free API providers", async () => {
    clearProviderEnv();
    llmRouterMocks.hasExternalLlmProvider.mockReturnValue(true);

    const chart = sampleChart();
    const chapters = paidReadingChapters(chart, "FULL");
    const weakChapter = chapters.find((chapter) => chapter.key === "money")!;
    const yearlyChapter = chapters.find((chapter) => chapter.key === "yearly-months")!;
    const attemptsByKey = new Map<string, number>();

    llmRouterMocks.generateWithLlmRouter.mockImplementation(async (options: { prompt: string }) => {
      const chapter = chapters.find((item) => options.prompt.includes(`Hãy viết chương ${item.title} (`));
      if (!chapter) throw new Error("Unknown chapter prompt");

      const attempt = (attemptsByKey.get(chapter.key) || 0) + 1;
      attemptsByKey.set(chapter.key, attempt);

      if (chapter.key === weakChapter.key && attempt === 1) {
        return {
          text: `# ${chapter.title}\n\n## ${chapter.requiredSections[0]}\nToo short.`,
          model: "groq/openai/gpt-oss-120b",
          provider: "groq",
        };
      }

      return {
        text: completeGeneratedChapter(chapter, `generated-${chapter.key}-attempt-${attempt}`, chart),
        model: "groq/openai/gpt-oss-120b",
        provider: "groq",
      };
    });

    const result = await generateReadingWithProgress(chart, "FULL", "all");
    const promptMeta = JSON.parse(result.prompt);
    const weakChapterMeta = promptMeta.chapters.find((chapter: { key: string }) => chapter.key === weakChapter.key);
    const weakChapterCalls = llmRouterMocks.generateWithLlmRouter.mock.calls.filter(([options]) =>
      String((options as { prompt: string }).prompt).includes(`Hãy viết chương ${weakChapter.title} (`),
    );
    const yearlyCalls = llmRouterMocks.generateWithLlmRouter.mock.calls.filter(([options]) =>
      String((options as { prompt: string }).prompt).includes(`Hãy viết chương ${yearlyChapter.title} (`),
    );

    expect(weakChapterCalls).toHaveLength(2);
    expect((weakChapterCalls[0][0] as { providerOrder?: string[] }).providerOrder).toEqual(["groq", "openrouter"]);
    expect((weakChapterCalls[1][0] as { providerOrder?: string[] }).providerOrder).toEqual(["groq", "openrouter"]);
    expect(yearlyCalls).toHaveLength(1);
    expect(weakChapterCalls[0][0].prompt).not.toContain(chart.input.fullName);
    expect(weakChapterCalls[0][0].prompt).not.toContain("Dương lịch:");
    expect(result.content).toContain(`generated-${weakChapter.key}-attempt-2`);
    expect(weakChapterMeta).toMatchObject({ key: weakChapter.key, model: "groq/openai/gpt-oss-120b", formatGuarded: false });
    expect(promptMeta).not.toHaveProperty("modelPolicy");
  });

  it("fails a paid reading when neither free provider can generate a chapter", async () => {
    clearProviderEnv();
    llmRouterMocks.hasExternalLlmProvider.mockReturnValue(true);
    llmRouterMocks.generateWithLlmRouter.mockResolvedValue(null);
    const progress = vi.fn();

    await expect(generateReadingWithProgress(sampleChart(), "FULL", "all", progress))
      .rejects.toThrow("tạm thời");
    expect(llmRouterMocks.generateWithLlmRouter).toHaveBeenCalledTimes(1);
    expect(progress).not.toHaveBeenCalled();
  });

  it("keeps a valid free intro when the model adds an overlong trailing paragraph", async () => {
    llmRouterMocks.hasExternalLlmProvider.mockReturnValue(true);
    const chart = sampleChart();
    const intro = splitFreeOverviewBlocks(buildInstantFreeOverview(chart)).blocks.intro;
    llmRouterMocks.generateWithLlmRouter.mockResolvedValue({
      text: intro.replaceAll(chart.input.fullName, "Người xem") + "\n\n" + "Chi tiết bổ sung. ".repeat(50),
      model: "groq/openai/gpt-oss-120b",
      provider: "groq",
    });

    const result = await generateFreeOverviewBlock(chart, "intro");

    expect(result.model).toBe("groq/openai/gpt-oss-120b");
    expect(result.content).toBe(intro);
  });

  it("generates the free overview block-by-block with lightweight LLM polishing", async () => {
    clearProviderEnv();
    llmRouterMocks.hasExternalLlmProvider.mockReturnValue(true);
    const chart = sampleChart();
    const llmContent = buildInstantFreeOverview(chart);
    const blocks = splitFreeOverviewBlocks(llmContent).blocks;

    llmRouterMocks.generateWithLlmRouter.mockImplementation(async (options: { prompt: string }) => {
      const key = Object.keys(blocks).find((blockKey) => options.prompt.includes(`BLOCK CẦN VIẾT: ${blockKey}`));
      if (!key) throw new Error("Unknown free overview block prompt");
      return {
        text: blocks[key as keyof typeof blocks],
        model: "groq/openai/gpt-oss-120b",
        provider: "groq",
      };
    });

    const result = await generateFreeOverview(chart);

    expect(FREE_OVERVIEW_MIN_WORDS).toBe(700);
    expect(FREE_OVERVIEW_MAX_WORDS).toBe(1350);
    expect(FREE_OVERVIEW_VERSION).toBe("free-reader-first-v14");
    expect(result.model).toBe("groq/openai/gpt-oss-120b");
    expect(result).not.toHaveProperty("prompt");
    expect(isCompleteFreeOverview(result.content)).toBe(true);
    expect(result.content).toBe(llmContent);
    expect(llmRouterMocks.generateWithLlmRouter).toHaveBeenCalledTimes(5);
    const prompts = llmRouterMocks.generateWithLlmRouter.mock.calls.map(([options]) => String((options as { prompt: string }).prompt));
    expect(prompts.every((prompt) => prompt.length < 7000)).toBe(true);
    expect(prompts.join("\n")).not.toContain(chart.input.fullName);
    expect(prompts[1]).toContain("Gọi người đọc là “bạn” và diễn đạt trực tiếp, không tự xưng");
    expect(prompts[1]).toContain("Chỉ nêu tháng hoặc thời điểm khi bản nháp có dữ kiện tương ứng");
    expect(prompts[0]).toContain("BLOCK CẦN VIẾT: intro");
    expect(prompts[0]).toMatch(/Tối đa \d+ từ/);
    expect(prompts[1]).toContain("BLOCK CẦN VIẾT: section_1");
    expect(prompts[0]).toContain("BẢN NHÁP HỢP LỆ ĐANG HIỂN THỊ NHANH");
    expect(prompts[0]).toContain("Không khen xã giao");
    expect(prompts.join("\n")).toContain("Bản FULL 9 chương");
    expect(prompts.join("\n")).toContain("3 câu hỏi với Cố vấn AI");
    expect(prompts.join("\n")).not.toContain("Trong mỗi mục, viết đúng năm nhãn");
    expect(llmRouterMocks.generateWithLlmRouter).toHaveBeenCalledWith(
      expect.objectContaining({
        temperature: 0.42,
        providerOrder: ["groq", "openrouter"],
        groqModel: "openai/gpt-oss-120b",
        attemptsPerProvider: 1,
      }),
    );
  });

  it("falls back to the instant seed overview when the first free LLM block is unavailable or invalid", async () => {
    clearProviderEnv();
    llmRouterMocks.hasExternalLlmProvider.mockReturnValue(true);
    llmRouterMocks.generateWithLlmRouter.mockResolvedValue({
      text: "Nội dung quá ngắn",
      model: "groq/openai/gpt-oss-120b",
      provider: "groq",
    });

    const result = await generateFreeOverview(sampleChart());

    expect(result.model).toBe("interpretation-rules-v2");
    expect(isCompleteFreeOverview(result.content)).toBe(true);
    expect(llmRouterMocks.generateWithLlmRouter).toHaveBeenCalledTimes(1);
  });

  it("does not keep asking later blocks after a structurally invalid free overview block", async () => {
    clearProviderEnv();
    llmRouterMocks.hasExternalLlmProvider.mockReturnValue(true);
    const chart = sampleChart();
    const blocks = splitFreeOverviewBlocks(buildInstantFreeOverview(chart)).blocks;
    llmRouterMocks.generateWithLlmRouter
      .mockResolvedValueOnce({
        text: blocks.intro,
        model: "groq/openai/gpt-oss-120b",
        provider: "groq",
      })
      .mockResolvedValueOnce({
        text: "## 1. Năng lực thiên phú (Cung Mệnh)\n\nNội dung quá ngắn",
        model: "groq/openai/gpt-oss-120b",
        provider: "groq",
      });

    const result = await generateFreeOverview(chart);

    expect(result.model).toBe("interpretation-rules-v2");
    expect(isCompleteFreeOverview(result.content)).toBe(true);
    expect(llmRouterMocks.generateWithLlmRouter).toHaveBeenCalledTimes(2);
  });

  it("rejects a free intro that cannot fit without dropping its only body paragraph", async () => {
    clearProviderEnv();
    llmRouterMocks.hasExternalLlmProvider.mockReturnValue(true);
    const chart = sampleChart();
    const blocks = splitFreeOverviewBlocks(buildInstantFreeOverview(chart)).blocks;
    const longIntro = `${blocks.intro} ${Array.from({ length: 40 }, () => "Đoạn thêm làm phần mở đầu vượt quá giới hạn cần thiết.").join(" ")}`;
    llmRouterMocks.generateWithLlmRouter.mockResolvedValue({
      text: longIntro,
      model: "groq/openai/gpt-oss-120b",
      provider: "groq",
    });

    const result = await generateFreeOverview(chart);

    expect(result.model).toBe("interpretation-rules-v2");
    expect(isCompleteFreeOverview(result.content)).toBe(true);
    expect(llmRouterMocks.generateWithLlmRouter).toHaveBeenCalledTimes(1);
  });

  it("renders the four assembled free preview blocks within the approved length", () => {
    const chart = youngSampleChart();
    const content = buildInstantFreeOverview(chart);

    expect(FREE_OVERVIEW_TEMPLATE_MIN_WORDS).toBe(700);
    expect(FREE_OVERVIEW_TEMPLATE_MAX_WORDS).toBe(1350);
    expect(countVisibleMarkdownWords(content)).toBeGreaterThanOrEqual(FREE_OVERVIEW_TEMPLATE_MIN_WORDS);
    expect(countVisibleMarkdownWords(content)).toBeLessThanOrEqual(FREE_OVERVIEW_TEMPLATE_MAX_WORDS);
    expect(content).toContain(`# Luận giải miễn phí dành cho ${chart.input.fullName}`);
    expect(content).toContain("## 1. Năng lực thiên phú (Cung Mệnh)");
    expect(content).toContain("## 2. Phong cách kiếm tiền (Cung Tài Bạch)");
    expect(content).toContain("## 3. Môi trường làm việc lý tưởng (Cung Quan Lộc)");
    expect(content).toContain(`## 4. Vận hạn năm ${chart.input.viewYear}`);
    expect(content.match(/🔒 Nâng cấp Premium để xem:/gu)).toHaveLength(4);
    expect(content.match(/^[-*]\s+\S/gmu)?.length).toBeGreaterThanOrEqual(12);
    expect(content).not.toContain("**Đọc nhanh:**");
    expect(content).not.toContain("**Lợi thế nổi bật:**");
    expect(content).not.toContain("**Điểm dễ vướng:**");
    expect(content).not.toContain("**Vì sao có nhận định này:**");
    expect(content).not.toContain("**Gợi ý thực tế:**");
    expect(content).not.toContain("[Block Nội dung -");
    expect(content).toContain("Bản FULL 9 chương");
    expect(content).toContain("lộ trình 12 tháng");
    expect(content).toContain("kế hoạch 30/90 ngày");
    expect(content).toContain("3 câu hỏi với Cố vấn AI");
    expect(content).toContain("Xem bản chuyên sâu khi bạn muốn tìm hiểu thêm.");
    expect(content).toContain(chart.input.fullName);
    expect(content).toMatch(/\bbạn\b/iu);
    expect(content).not.toMatch(/người đọc|người này|đương số|\bmình\b/iu);
    expect(content).not.toContain("giống như");
    expect(content).not.toContain(PAID_FULL_WORD_TARGET);
  });

  it("accepts only complete four-section premium-hook previews inside the guard range", () => {
    const content = buildInstantFreeOverview(sampleChart());

    expect(isCompleteFreeOverview(content)).toBe(true);
    expect(isCompleteFreeOverview(content.replace("## 2. Phong cách kiếm tiền (Cung Tài Bạch)", "## Ghi chú"))).toBe(false);
    expect(isCompleteFreeOverview(content.replace("🔒 Nâng cấp Premium để xem:", "Phần còn lại"))).toBe(false);
    expect(isCompleteFreeOverview(content.replace(/Bản FULL 9 chương/giu, "Bản FULL"))).toBe(false);
    expect(isCompleteFreeOverview(content.replace(/lộ trình 12 tháng/giu, "lộ trình năm"))).toBe(false);
    expect(isCompleteFreeOverview(content.replace(/kế hoạch 30\/90 ngày/giu, "kế hoạch hành động"))).toBe(false);
    expect(isCompleteFreeOverview(content.replace(/3 câu hỏi với Cố vấn AI/giu, "hỏi đáp thêm"))).toBe(false);
    expect(isCompleteFreeOverview(content.replace("## 1. Năng lực thiên phú (Cung Mệnh)", "## 1. Năng lực thiên phú (Cung Mệnh)\n\n**Đọc nhanh:** nhãn cũ"))).toBe(false);
    expect(isCompleteFreeOverview(content.split("## 3. Môi trường làm việc lý tưởng (Cung Quan Lộc)")[0])).toBe(false);
    expect(isDisplayableFreeOverview(content.replace(/^## 4\. Vận hạn năm .+$/mu, "## Ghi chú vận hạn"))).toBe(false);
    expect(isCompleteFreeOverview(`${content} ${"thêm ".repeat(300)}`)).toBe(false);
  });

  it("rejects a rewrite that drops or empties the chart evidence or self-check", () => {
    const chart = sampleChart();
    const content = buildInstantFreeOverview(chart);
    const block = splitFreeOverviewBlocks(content).blocks.section_1;
    expect(isCompleteFreeOverviewBlock("section_1", chart, block)).toBe(true);
    for (const [pattern, replacement] of [
      [/Căn cứ từ lá số:/u, "Cách nhìn chung:"],
      [/Căn cứ từ lá số:[^\n]+/u, "Căn cứ từ lá số:"],
      [/Để tự đối chiếu[:,]/u, "Câu hỏi khác:"],
      [/Để tự đối chiếu[:,][^\n]+/u, "Để tự đối chiếu:"],
    ] as const) {
      expect(isCompleteFreeOverviewBlock("section_1", chart, block.replace(pattern, replacement))).toBe(false);
      expect(isCompleteFreeOverview(content.replace(pattern, replacement))).toBe(false);
    }
  });

  it("budgets all accepted rewrites so their assembled report still fits", () => {
    const chart = sampleChart();
    const draft = buildInstantFreeOverview(chart);
    const { blocks } = splitFreeOverviewBlocks(draft);
    const accepted = { ...blocks };
    for (const key of Object.keys(blocks) as Array<keyof typeof blocks>) {
      let candidate = blocks[key];
      while (isCompleteFreeOverviewBlock(key, chart, `${candidate}\n\nthêm`)) {
        candidate += "\n\nthêm";
      }
      accepted[key] = candidate;
      expect(isCompleteFreeOverviewBlock(key, chart, `${candidate}\n\nthêm`)).toBe(false);
    }
    const assembled = assembleFreeOverviewContent(draft, accepted);
    expect(countVisibleMarkdownWords(assembled)).toBeLessThanOrEqual(FREE_OVERVIEW_MAX_WORDS);
    expect(isCompleteFreeOverview(assembled)).toBe(true);
  });

  it("defines eight interpretive chapters and one consolidated action chapter", () => {
    const chart = sampleChart();
    const chapters = paidReadingChapters(chart, "FULL");

    expect(chapters).toHaveLength(9);
    expect(chapters.map((chapter) => chapter.title)).toEqual([
      "Chương 1: Tổng quan lá số",
      "Chương 2: Mệnh, Thân và khí chất cốt lõi",
      "Chương 3: 12 cung trọng yếu",
      "Chương 4: Công việc và định hướng sự nghiệp",
      "Chương 5: Tài chính và cách quản trị tiền bạc",
      "Chương 6: Tình cảm, hôn nhân, gia đình",
      "Chương 7: Sức khỏe, tinh thần, nhịp sống",
      "Chương 8: Vận hạn năm 2026 và gợi ý theo từng tháng",
      "Chương 9: Kế hoạch hành động cá nhân",
    ]);
    expect(chapters.some((chapter) => chapter.requiredSections.includes("Dữ kiện lá số đã dùng"))).toBe(false);
    expect(chapters.some((chapter) => chapter.requiredSections.includes("Cơ sở tử vi cần nắm"))).toBe(false);
    expect(chapters.slice(0, 8).every((chapter) => chapter.requiredSections.join("|") === "Căn cứ từ lá số")).toBe(true);
    expect(chapters[8]).toMatchObject({
      key: "action-plan",
      requiredSections: ["30 ngày đầu", "Từ ngày 31 đến ngày 90"],
    });
    expect(PAID_FULL_WORD_TARGET).toBe("5.000-7.000 từ");
    expect(chapters.find((chapter) => chapter.key === "relationship")?.targetWords).toBe("450-700 từ");
    expect(chapters.find((chapter) => chapter.key === "health")?.targetWords).toBe("400-650 từ");
    const upperTargets = chapters.map((chapter) => Number(chapter.targetWords.match(/-(\d[\d.]*)/)?.[1].replace(/\./g, "") || 0));
    expect(Math.max(...upperTargets)).toBeLessThanOrEqual(1300);
  });

  it("keeps evidence in prose and removes the technical data dashboard", async () => {
    clearProviderEnv();

    const chart = sampleChart();
    const chapters = paidReadingChapters(chart, "FULL");
    const prompt = paidReadingChapterPrompt(
      chart,
      "FULL",
      "all",
      { title: "Luận giải toàn bộ", evidence: ["Mệnh: Sơn đầu Hỏa", "Lưu niên: L.Kình Dương (H)"] },
      chapters[0],
      0,
      chapters.length,
    );

    const { content } = await generateReading(chart, "FULL", "all");

    expect(prompt).not.toContain("Trung tâm dữ liệu lá số");
    expect(prompt).toContain("viết đoạn văn đi thẳng vào chuyện của bạn");
    expect(prompt).toContain('Cuối chương đặt mục "## Căn cứ từ lá số" đúng một lần');
    expect(prompt).toContain("Mỗi chương trả lời một câu hỏi riêng");
    expect(prompt).toContain("2-4");
    expect(prompt).toContain("tình huống cụ thể");
    expect(prompt).not.toContain("Dữ kiện các cung trọng yếu:");

    expect(content.match(/## Dữ kiện lá số đã dùng/g)).toBeNull();
    expect(content).not.toContain("# Trung tâm dữ liệu lá số");
    expect(content).not.toContain("## Cẩm nang hành động");
  });

  it("builds a bounded action context from prior anchors and bold conclusions", () => {
    const context = buildPaidActionPlanContext([
      "# Chương 1\n## Mỏ neo\n**Nội lực bền bỉ.**\n## Luận giải chi tiết\nBỏ qua đoạn dài.",
      "# Chương 2\n## Mỏ neo\nĐiểm neo thứ hai.\n## Luận giải chi tiết\n**Kiểm tra dữ kiện trước quyết định.**",
      "# Chương 3\n\nMỗi lần đổi người duyệt, thời gian bàn giao cũng thay đổi.\n\n## Căn cứ từ lá số\nBảng sao.",
    ]);

    expect(context).toContain("Chương 1");
    expect(context).toContain("Nội lực bền bỉ");
    expect(context).toContain("Chương 2");
    expect(context).toContain("Kiểm tra dữ kiện trước quyết định");
    expect(context).not.toContain("Bỏ qua đoạn dài");
    expect(context).toContain("Mỗi lần đổi người duyệt");
    expect(context).not.toContain("Bảng sao");
    expect(context.length).toBeLessThanOrEqual(12_000);
  });

  it("accepts substantial prose under natural headings and rejects the repeated report template", () => {
    const chapter = paidReadingChapters(sampleChart(), "FULL").find(({ key }) => key === "career")!;
    const paragraph = "Khi nhận một việc đang dang dở, bạn có thể dành buổi đầu để hỏi ai đang chờ kết quả và chỗ nào chưa có người quyết. ".repeat(5).trim();
    const prose = `# ${chapter.title}\n\n${paragraph}\n\n${paragraph}\n\n## Khi trách nhiệm chưa rõ\n\n${paragraph}\n\n${paragraph}\n\n## Căn cứ từ lá số\nCung Quan Lộc cho biết cách bạn làm việc.`;
    expect(isCompletePaidChapter(prose, chapter)).toBe(true);
    expect(isCompletePaidChapter(prose.replace("Khi trách nhiệm chưa rõ", "Trong đời sống"), chapter)).toBe(false);
    expect(isCompletePaidChapter(`# ${chapter.title}\n\nMột đoạn ngắn.\n\n## Căn cứ từ lá số\n${paragraph.repeat(8)}`, chapter)).toBe(false);
  });

  it("checks the palace and the time layer of cited signs against the chart", () => {
    const chart = sampleChart();
    const chapter = paidReadingChapters(chart, "FULL").find(({ key }) => key === "yearly-months")!;
    const birthPalace = chart.palaces.find((palace) => palace.supportStars.some((star) => star.startsWith("Hóa ")))!;
    const birthSign = birthPalace.supportStars.find((star) => star.startsWith("Hóa "))!;
    const yearPalace = chart.palaces.find((palace) => palace.yearlyStars.length > 0)!;
    const yearSign = yearPalace.yearlyStars[0];
    const report = completeGeneratedChapter(chapter, "annual").split("## Căn cứ từ lá số")[0]
      + `## Căn cứ từ lá số\n- Cung ${birthPalace.name}, lá số gốc: ${birthSign} — Nêu bối cảnh.\n- Cung ${yearPalace.name}, lưu niên: ${yearSign} — Nêu việc cần nhìn lại.`;
    expect(isCompletePaidChapter(report, chapter, chart)).toBe(true);
    expect(isCompletePaidChapter(report.replace(`Cung ${birthPalace.name},`, `Cung ${birthPalace.name} tại ${birthPalace.branch},`), chapter, chart)).toBe(true);
    expect(isCompletePaidChapter(report.replace(`lá số gốc: ${birthSign}`, `lưu niên: ${birthSign}`), chapter, chart)).toBe(false);
    expect(isCompletePaidChapter(report.replace(yearSign, "L.Sao không có"), chapter, chart)).toBe(false);
    const wrongPalace = chart.palaces.find((palace) => !palace.yearlyStars.includes(yearSign))!;
    expect(isCompletePaidChapter(report.replace(`Cung ${yearPalace.name}, lưu niên`, `Cung ${wrongPalace.name}, lưu niên`), chapter, chart)).toBe(false);
  });

  it("supplies the actual career trines and opposing palace without leaking annual signs into the natal chapter", () => {
    const chart = sampleChart();
    const chapter = paidReadingChapters(chart, "FULL").find(({ key }) => key === "career")!;
    const focus = { title: "Luận giải toàn bộ", evidence: [] };
    const prompt = paidReadingChapterPrompt({ ...chart, palaces: chart.palaces.toReversed() }, "FULL", "all", focus, chapter, 3, 9);

    expect(prompt).toMatch(/Quan Lộc: tam hợp (?:Mệnh, Tài Bạch|Tài Bạch, Mệnh); đối cung Phu Thê/u);
    expect(prompt).toContain("Tứ Hóa trong lớp lá số gốc thuộc năm sinh");
    expect(prompt).not.toContain("| lưu niên 2026:");
    expect(prompt).not.toContain("- Cung Điền Trạch tại");
  });

  it("rejects extra chapter headings and empty monthly entries", () => {
    const chapter = paidReadingChapters(sampleChart(), "FULL").find(({ key }) => key === "yearly-months")!;
    const complete = completeGeneratedChapter(chapter, "annual");
    expect(isCompletePaidChapter(complete, chapter)).toBe(true);
    expect(isCompletePaidChapter(complete.replace(/^### Tháng (\d+): .+$/gmu, "### Tháng $1"), chapter)).toBe(true);
    expect(isCompletePaidChapter(complete.replaceAll("### Tháng ", "## Tháng "), chapter)).toBe(true);
    expect(isCompletePaidChapter(complete.replace("## Căn cứ từ lá số", "## Căn cứ từ lá số\nDữ kiện.\n\n## Căn cứ từ lá số"), chapter)).toBe(false);
    expect(isCompletePaidChapter(`# Mục thừa\n${complete}`, chapter)).toBe(false);
    expect(isCompletePaidChapter(complete.replace("### Tháng 2: Ưu tiên việc rõ ràng.\n\nKiểm tra trước khi quyết định.", "### Tháng 2: Ưu tiên việc rõ ràng."), chapter)).toBe(false);
  });

  it("formats strategic full chapters as life pillars and yearly timeline cards", () => {
    const chart = sampleChart("male");
    const chapters = paidReadingChapters(chart, "FULL");
    const twelvePalacesChapter = chapters.find((chapter) => chapter.key === "twelve-palaces")!;
    const yearlyChapter = chapters.find((chapter) => chapter.key === "yearly-months")!;

    const twelvePalacesPrompt = paidReadingChapterPrompt(
      chart,
      "FULL",
      "all",
      { title: "Luận giải toàn bộ", evidence: ["Mệnh: Thiên Đồng (H)", "Tài Bạch: Vô chính diệu"] },
      twelvePalacesChapter,
      2,
      chapters.length,
    );
    const yearlyPrompt = paidReadingChapterPrompt(
      chart,
      "FULL",
      "all",
      { title: "Luận giải toàn bộ", evidence: ["Vận năm: L.Kình Dương", "Đại vận: Quan Lộc"] },
      yearlyChapter,
      7,
      chapters.length,
    );

    expect(twelvePalacesPrompt).toContain("Luận đủ 12 cung");
    expect(twelvePalacesPrompt).toContain("Mỗi cung cần có ý riêng trong mạch đó");
    expect(yearlyPrompt).toContain("### Tháng 1 đến ### Tháng 12");
    expect(yearlyPrompt).toContain("một việc nên kiểm tra và một việc có thể làm");
  });

  it("builds paid prompts with word target, address, star states and yearly-star requirements", () => {
    const chart = sampleChart("male");
    const chapters = paidReadingChapters(chart, "FULL");
    const yearlyChapter = chapters.find((chapter) => chapter.key === "yearly-months");
    expect(yearlyChapter).toBeDefined();

    const prompt = paidReadingChapterPrompt(
      chart,
      "FULL",
      "all",
      { title: "Luận giải toàn bộ", evidence: ["Mệnh: Sơn đầu Hỏa", "Lưu niên: L.Kình Dương (H)"] },
      yearlyChapter!,
      7,
      chapters.length,
    );

    expect(prompt).toContain(PAID_FULL_WORD_TARGET);
    expect(prompt).toContain("Xưng hô ưu tiên");
    expect(prompt).toContain("Xưng hô ưu tiên trong bài: bạn");
    expect(prompt).toContain("Giải nghĩa thuật ngữ bằng một câu ngắn");
    expect(prompt).toContain("| lưu niên 2026:");
    expect(prompt).toContain("đủ 12 mục");
    expect(prompt).toContain("Không tự tính lại lá số");
  });

  it("guides yearly full chapters away from prompt leakage, repeated greetings and robotic monthly loops", () => {
    const chart = sampleChart("male");
    const chapters = paidReadingChapters(chart, "FULL");
    const yearlyChapter = chapters.find((chapter) => chapter.key === "yearly-months")!;
    const prompt = paidReadingChapterPrompt(
      chart,
      "FULL",
      "all",
      { title: "Luận giải toàn bộ", evidence: ["Mệnh: Sơn đầu Hỏa", "Lưu niên: L.Kình Dương (H)"] },
      yearlyChapter,
      7,
      chapters.length,
    );

    expect(prompt).toContain("Không lặp lại lời chào ở đầu chương");
    expect(prompt).toContain("không được in lại nhãn nội bộ");
    expect(prompt).toContain("như lịch tự đối chiếu");
    expect(prompt).toContain("phát triển từ 2–3 chủ đề đã luận cho chính lá số này");
    expect(prompt).toContain("không tự an nguyệt vận");
    expect(prompt).not.toContain("khởi động kế hoạch và kiểm tra nền tảng");
    expect(prompt).not.toContain("Cung tham chiếu");
  });

  it("guides paid readings toward simple older-reader language and concrete value", () => {
    const chart = sampleChart("male");
    const chapters = paidReadingChapters(chart, "PALACE");
    const prompt = paidReadingChapterPrompt(
      chart,
      "PALACE",
      "Mệnh",
      { title: "Cung Mệnh", evidence: ["Mệnh có Thiên Tướng (H)", "Thân cư Mệnh"] },
      chapters[0],
      0,
      chapters.length,
    );

    expect(prompt).toContain("người lớn tuổi");
    expect(prompt).toContain("câu ngắn");
    expect(prompt).toContain("tình huống cụ thể");
    expect(prompt).toContain("mỗi thuật ngữ tử vi phải được giải thích ngay bằng lời đời thường");
    expect(prompt).toContain("tránh từ chuyên môn khi không cần");
    expect(prompt).toContain("đọc xong hiểu ngay mình nên chú ý điều gì");
    expect(prompt).not.toContain("Tránh hiệu ứng Barnum");
    expect(prompt).not.toContain("Actionable Advice");
    expect(prompt).not.toContain("vũ khí");
    expect(prompt).not.toContain("cạm bẫy");
  });

  it("adapts past fate readings into present-cause and future-direction prompts", () => {
    const chart = sampleChart();
    const chapters = paidReadingChapters(chart, "TIEU_VAN");
    const prompt = paidReadingChapterPrompt(
      chart,
      "TIEU_VAN",
      "tieu-2023",
      { title: "Tiểu vận năm 2023", evidence: ["Lưu niên có Kình Dương, Tuế Phá", "Văn Xương, Văn Khúc hội chiếu"] },
      chapters[0],
      0,
      chapters.length,
    );

    expect(prompt).toContain("Phạm vi này nằm trong quá khứ so với năm xem 2026");
    expect(prompt).toContain("không khuyên người đọc làm việc trong năm đã qua");
    expect(prompt).toContain("Quá khứ -> nguyên nhân hiện tại -> định hướng tương lai");
    expect(prompt).toContain("không coi sự kiện chưa được xác nhận là đã xảy ra");
    expect(prompt).toContain("tàn dư của giai đoạn cũ");
  });

  it("uses focused section format for palace and fate item readings", () => {
    const chart = sampleChart();
    const chapters = paidReadingChapters(chart, "PALACE");
    const prompt = paidReadingChapterPrompt(
      chart,
      "PALACE",
      "Mệnh",
      { title: "Cung Mệnh", evidence: ["Mệnh có Thiên Tướng (H)"] },
      chapters[0],
      0,
      chapters.length,
    );

    expect(chapters).toHaveLength(1);
    expect(chapters[0].title).not.toContain("Chương");
    expect(chapters[0].requiredSections).toEqual(["Tóm tắt dễ hiểu", "Dữ kiện tử vi đã dùng", "Luận giải theo đời sống", "Điều cần lưu ý", "Gợi ý nên làm"]);
    expect(prompt).toContain("# Luận cung: Mệnh");
    expect(prompt).toContain("phần luận giải");
  });

  it("builds a focused paid prompt for yearly minor fate readings", () => {
    const chart = sampleChart();
    const chapters = paidReadingChapters(chart, "TIEU_VAN");
    const prompt = paidReadingChapterPrompt(
      chart,
      "TIEU_VAN",
      "tieu-2026",
      { title: "Tiểu vận năm 2026", evidence: ["Nền đại vận: 34-43 tuổi tại cung Quan Lộc"] },
      chapters[0],
      0,
      chapters.length,
    );

    expect(chapters).toHaveLength(1);
    expect(chapters[0].title).toBe("Luận tiểu vận");
    expect(chapters[0].instruction).toContain("năm đang mở khóa");
    expect(prompt).toContain("# Luận tiểu vận: tieu-2026");
    expect(prompt).toContain("Tiểu vận năm 2026");
    expect(prompt).toContain("BẮT BUỘC độ dài riêng phần này");
    expect(prompt).toContain("ít nhất 3 bullet hành động");
  });

  it("keeps focused unlock prompts compact without removing paid-quality guardrails", () => {
    const chart = sampleChart("male");
    const chapters = paidReadingChapters(chart, "PALACE");
    const prompt = paidReadingChapterPrompt(
      chart,
      "PALACE",
      "Mệnh",
      { title: "Cung Mệnh", evidence: ["Mệnh có Thiên Tướng (H)", "Thân cư Mệnh"] },
      chapters[0],
      0,
      chapters.length,
    );

    expect(prompt).not.toContain("Dữ liệu lá số JSON đầy đủ");
    expect(prompt).not.toContain('"palaces"');
    expect(prompt).toContain("Dữ liệu trọng tâm đã rút gọn");
    expect(prompt).toContain("người lớn tuổi");
    expect(prompt).toContain("câu ngắn");
    expect(prompt).toContain("tình huống cụ thể");
    expect(prompt).toContain("mỗi thuật ngữ tử vi phải được giải thích ngay bằng lời đời thường");
    expect(prompt).toContain("đọc xong hiểu ngay mình nên chú ý điều gì");
    expect(prompt).toContain("Mệnh");
    expect(prompt).toContain("Thân");
  });

  it("sizes token budgets to each full chapter instead of over-allocating every chapter", () => {
    const chart = sampleChart();
    const fullChapters = paidReadingChapters(chart, "FULL");
    const overviewChapter = fullChapters[0];
    const fullYearChapter = paidReadingChapters(chart, "FULL").find((chapter) => chapter.key === "yearly-months")!;
    const palaceChapter = paidReadingChapters(chart, "PALACE")[0];
    const dailyChapter = paidReadingChapters(chart, "NHAT_VAN")[0];

    expect(paidReadingMaxTokens("FULL", overviewChapter)).toBeLessThan(PAID_READING_CHAPTER_MAX_TOKENS);
    expect(paidReadingMaxTokens("FULL", fullYearChapter)).toBeGreaterThan(paidReadingMaxTokens("FULL", overviewChapter));
    expect(paidReadingMaxTokens("PALACE", palaceChapter)).toBeLessThan(PAID_READING_CHAPTER_MAX_TOKENS);
    expect(paidReadingMaxTokens("NHAT_VAN", dailyChapter)).toBeLessThan(paidReadingMaxTokens("PALACE", palaceChapter));
  });

  it("rejects paid chapters that are too short or miss required sections", () => {
    const chart = sampleChart();
    const chapter = paidReadingChapters(chart, "TIEU_VAN")[0];
    const filler = Array.from({ length: 560 }, (_, index) => `ý-${index}`).join(" ");
    const complete = `# Luận tiểu vận: tieu-2026

## Tóm tắt dễ hiểu
${filler}

## Dữ kiện tử vi đã dùng
- Mệnh, Thân, đại vận và sao lưu năm đã được đối chiếu.

## Luận giải theo đời sống
${filler}

## Điều cần lưu ý
- Không kết luận tuyệt đối.
- Quản trị giấy tờ, tiền bạc và sức khỏe.

## Gợi ý nên làm
- Chọn một việc quan trọng nhất trong quý tới.
- Tránh mở rộng khi nguồn lực chưa rõ.
- Kiểm tra lại kế hoạch sau mỗi tháng.`;

    expect(isCompletePaidChapter("# Luận tiểu vận\n\n## Tóm tắt dễ hiểu\nQuá ngắn.", chapter)).toBe(false);
    expect(isCompletePaidChapter(complete.replace("## Điều cần lưu ý", "## Lưu ý"), chapter)).toBe(false);
    expect(isCompletePaidChapter(complete, chapter)).toBe(true);
  });

  it("returns a structured 9-chapter fallback when no LLM provider is configured", async () => {
    clearProviderEnv();

    const { content, prompt, model } = await generateReading(sampleChart(), "FULL", "all");
    const chapters = paidReadingChapters(sampleChart(), "FULL");

    expect(model).toBe("template-fallback");
    for (const chapter of chapters) {
      expect(content).toContain(`# ${chapter.title}`);
    }
    expect(content).not.toContain("## Điều đáng chú ý");
    expect(content).not.toContain("## Trong đời sống");
    expect(content).not.toContain("## Cẩm nang hành động");
    expect(content).not.toContain("# Trung tâm dữ liệu lá số");
    expect(content).toContain("# Chương 9: Kế hoạch hành động cá nhân");
    expect(content).toContain("## 30 ngày đầu");
    expect(content).toContain("Gợi ý 12 tháng");
    expect(content).not.toContain("Chương này được dựng từ dữ liệu lá số");
    expect(content).not.toContain("Dữ kiện trọng yếu");

    const monthBodies = Array.from(content.matchAll(/^### Tháng \d+:\s*(.+)$/gm), (match) => match[1]);
    expect(monthBodies).toHaveLength(12);
    expect(new Set(monthBodies).size).toBe(12);
    expect(content).not.toContain("**Điều cần kiểm tra:");
    expect(content).not.toContain("**Việc có thể làm:");
    expect(prompt).toContain("paid-chart-synthesis-v10");
  });

  it("upgrades a stored report's old fallback chapter without changing authored chapters", () => {
    const chart = sampleChart();
    const [overview, , , , money] = paidReadingChapters(chart, "FULL");
    const authored = `# ${money.title}\n\n## Mỏ neo\nBạn thường cân nhắc kỹ khi nhận việc mới.`;
    const legacy = `# ${overview.title}\n\n## Mỏ neo\nChương này nên được đọc như một bản định hướng nhanh trước khi đi vào chi tiết: lời dẫn cũ.\n\n${authored}`;
    const refreshed = refreshLegacyPaidReading(chart, legacy);
    expect(refreshed).toContain(`# ${overview.title}\n\nBạn`);
    expect(refreshed).toContain("## Căn cứ từ lá số");
    expect(refreshed).not.toContain("lời dẫn cũ");
    expect(refreshed.endsWith(authored)).toBe(true);
    expect(refreshLegacyPaidReading(chart, refreshed)).toBe(refreshed);
  });

  it("preserves the action plan and progress key of a legacy eight-chapter report", () => {
    const chart = sampleChart();
    const legacy = paidReadingChapters(chart, "FULL").slice(0, 8).map(({ title }) =>
      `# ${title}\n\n## Mỏ neo\nChương này nên được đọc như một bản định hướng nhanh trước khi đi vào chi tiết:\n\n## Cẩm nang hành động\n- Việc đã lưu của ${title}.`,
    ).join("\n\n");
    const refreshed = normalizePaidReading(refreshLegacyPaidReading(chart, legacy));
    expect(refreshed.chapters).toHaveLength(9);
    expect(refreshed.chapters.at(-1)?.key).toBe("ke-hoach-hanh-dong-ca-nhan");
    expect(refreshed.chapters.at(-1)?.body.match(/Việc đã lưu của/g)).toHaveLength(8);
  });

  it("computes 5 directional score groups for the advanced report header", () => {
    const summary = getDeepReadingSummary(sampleChart());

    expect(summary.scores).toHaveLength(5);
    expect(summary.scores.map((score) => score.label)).toEqual(["Công việc", "Tài chính", "Tình cảm", "Sức khỏe", "Vận năm"]);
    expect(summary.scores.every((score) => score.value >= 35 && score.value <= 92)).toBe(true);
  });
});
