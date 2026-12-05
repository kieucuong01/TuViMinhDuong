import { type TuViChart } from "@/lib/chart";
import { buildChartEvidenceProfile, formatChartEvidence } from "@/lib/chart-evidence";
import { buildFreeOverviewFromInterpretationRules, buildFreeReadingSections } from "@/lib/free-overview-engine";
import { countVisibleMarkdownWords } from "@/lib/free-overview-presentation";
import { generateWithLlmRouter, hasExternalLlmProvider } from "@/lib/llm-router";
import { loadInterpretationRules } from "@/lib/interpretation-rules";
import { formatPaidChapterEvidence, hasGroundedPaidChapterEvidence } from "@/lib/paid-reading-evidence";
import { FEATURE_PRICES, type ReadingKey } from "@/lib/pricing";

export const FREE_OVERVIEW_MIN_WORDS = 700;
export const FREE_OVERVIEW_MAX_WORDS = 1350;
export const FREE_OVERVIEW_TEMPLATE_MIN_WORDS = FREE_OVERVIEW_MIN_WORDS;
export const FREE_OVERVIEW_TEMPLATE_MAX_WORDS = 1350;
export const PAID_READING_CHAPTER_MAX_TOKENS = 7000;
export const FREE_OVERVIEW_VERSION = "free-reader-first-v14";
export const PAID_READING_VERSION = "paid-chart-synthesis-v10";
export const PAID_FULL_WORD_TARGET = "5.000-7.000 từ";
export const READING_PROVIDER_ORDER = ["groq", "openrouter"] as const;
const READING_GROQ_MODEL = "openai/gpt-oss-120b";
const READING_SUBJECT = "Người xem";
const READING_UNAVAILABLE = "Dịch vụ luận giải đang tạm thời quá tải. Bạn có thể thử lại sau.";
export const FREE_OVERVIEW_BLOCK_KEYS = ["intro", "section_1", "section_2", "section_3", "section_4"] as const;
export type FreeOverviewBlockKey = (typeof FREE_OVERVIEW_BLOCK_KEYS)[number];

const IMPORTANT_PALACES = ["Mệnh", "Thân", "Quan Lộc", "Tài Bạch", "Phu Thê", "Tật Ách", "Thiên Di"];
const GOOD_STAR_HINTS = ["Lộc", "Khoa", "Quyền", "Tả", "Hữu", "Xương", "Khúc", "Khôi", "Việt", "Thiên Mã", "Long Trì", "Phượng"];
const RISK_STAR_HINTS = ["Kình", "Đà", "Không", "Kiếp", "Hỏa", "Linh", "Tang", "Hổ", "Khốc", "Hư", "Riêu", "Kỵ", "Thiên La", "Địa Võng"];

type DeepScoreKey = "career" | "money" | "love" | "health" | "year";

export type DeepReadingScore = {
  key: DeepScoreKey;
  label: string;
  value: number;
};

export type PaidReadingChapter = {
  key: string;
  title: string;
  requiredSections: string[];
  instruction: string;
  targetWords: string;
};

function chartForReadingProvider(chart: TuViChart): TuViChart {
  return { ...chart, input: { ...chart.input, fullName: READING_SUBJECT } };
}

function isLlmDisabledForSmoke() {
  return process.env.PLAYWRIGHT_DISABLE_LLM === "1";
}

export function countWords(content: string) {
  return content.trim().split(/\s+/).filter(Boolean).length;
}

export async function runReadingChapterTasks<TInput, TOutput>(
  items: TInput[],
  limit: number,
  worker: (item: TInput, index: number) => Promise<TOutput>,
) {
  if (items.length === 0) return [] as TOutput[];
  const concurrency = Math.max(1, Math.min(items.length, Math.floor(limit) || 1));
  const results = new Array<TOutput>(items.length);
  let nextIndex = 0;

  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (nextIndex < items.length) {
        const index = nextIndex;
        nextIndex += 1;
        results[index] = await worker(items[index], index);
      }
    }),
  );

  return results;
}

function paidChapterMinimumWords(chapter: PaidReadingChapter) {
  const lowerTarget = Number(chapter.targetWords.replace(/\./g, "").match(/\d+/)?.[0] || 650);
  if (chapter.key === "focused-reading") return Math.min(650, Math.max(360, Math.floor(lowerTarget * 0.55)));
  return Math.floor(lowerTarget * 0.8);
}

export function isCompletePaidChapter(content: string, chapter: PaidReadingChapter, chart?: TuViChart) {
  const trimmed = content.trim();
  if (!trimmed) return false;

  const firstLine = trimmed.split(/\r?\n/, 1)[0];
  const hasStartLine = chapter.key === "focused-reading"
    ? /^#\s+\S/u.test(firstLine)
    : firstLine === `# ${chapter.title}` && trimmed.match(/^# /gmu)?.length === 1;
  const sections = Array.from(trimmed.matchAll(/^## (.+)\r?\n([\s\S]*?)(?=^#{1,2} |(?![\s\S]))/gmu));
  const isFocused = chapter.key === "focused-reading";
  const hasRequiredSections = isFocused
    ? chapter.requiredSections.every((section, index) => sections[index]?.[1].trim() === section && sections[index][2].trim())
    : chapter.requiredSections.every((section) => {
      const matches = sections.filter(([, heading]) => heading.trim() === section);
      return matches.length === 1 && matches[0][2].trim().length > 0;
    }) && (chapter.key === "action-plan" || sections.at(-1)?.[1].trim() === "Căn cứ từ lá số");
  const prose = trimmed.split(/^## Căn cứ từ lá số[ \t]*$/mu, 1)[0]
    .replace(/^(?:#{1,6} |[ \t]*(?:[-*+] |\d+[.)] )).*$/gmu, "");
  const proseParagraphs = prose.split(/\r?\n(?:[ \t]*\r?\n)+/u).filter((paragraph) => countWords(paragraph) >= 25);
  const hasEnoughWords = isFocused
    ? countWords(trimmed) >= paidChapterMinimumWords(chapter)
    : countVisibleMarkdownWords(prose) >= paidChapterMinimumWords(chapter) && proseParagraphs.length >= 4;
  const hasExpectedStyle = isFocused
    ? (trimmed.match(/^\s*[-*]\s+\S/gm) || []).length >= 3
    : !sections.some(([, title]) => /^(?:Điều đáng chú ý|Trong đời sống|Tự đối chiếu|Mỏ neo|Luận giải chi tiết)$/u.test(title.trim()));
  const hasYearlyMonths =
    chapter.key !== "yearly-months" ||
    Array.from(trimmed.matchAll(/^#{2,3} Tháng (\d{1,2})(?:[ \t]*[:–—-][^\r\n]*)?[ \t]*\r?\n([\s\S]*?)(?=^#{1,3} |(?![\s\S]))/gmu))
      .filter((month) => month[2].trim()).map((month) => Number(month[1]))
      .join(",") === "1,2,3,4,5,6,7,8,9,10,11,12";

  return hasStartLine && hasRequiredSections && hasEnoughWords && hasExpectedStyle && hasYearlyMonths
    && (!chart || isFocused || chapter.key === "action-plan" || hasGroundedPaidChapterEvidence(trimmed, chart, chapter.key));
}

export function isCompleteFreeOverview(content: string) {
  const requiredHeadings = [
    "## 1. Năng lực thiên phú (Cung Mệnh)",
    "## 2. Phong cách kiếm tiền (Cung Tài Bạch)",
    "## 3. Môi trường làm việc lý tưởng (Cung Quan Lộc)",
    /^## 4\. Vận hạn năm \d{4} \(Năm .+\)$/u,
  ];
  const wordCount = countVisibleMarkdownWords(content);
  const hasChartEvidence = /(cung|mệnh|thân|sao|đại vận|tuần|triệt)/iu.test(content);
  const h2Headings = Array.from(content.matchAll(/^##\s+\d+\.\s+.+$/gmu), (match) => match[0].trim());
  const headingsMatch =
    h2Headings.length === requiredHeadings.length &&
    requiredHeadings.every((heading, index) =>
      typeof heading === "string" ? h2Headings[index] === heading : heading.test(h2Headings[index] || ""),
    );
  const premiumHooks = content.match(/🔒\s*Nâng cấp Premium để xem:/gu)?.length || 0;
  const allH2Headings = Array.from(content.matchAll(/^##\s+.+$/gmu));
  const numberedSections = allH2Headings
    .filter((match) => /^##\s+\d+\./u.test(match[0]))
    .map((match) => {
      const start = (match.index || 0) + match[0].length;
      const nextHeading = allH2Headings.find((candidate) => (candidate.index || 0) > (match.index || 0));
      return content.slice(start, nextHeading?.index ?? content.length).trim();
    });
  const sectionsHaveNarrativeArc =
    numberedSections.length === 4 &&
    numberedSections.every((section) => {
      const [freeBody = "", premiumBody = ""] = section.split(/🔒\s*Nâng cấp Premium để xem:/u);
      const paragraphs = freeBody.split(/\n\s*\n/u).filter((paragraph) => paragraph.trim().length > 0);
      const premiumBullets = premiumBody.match(/^\s*[-*]\s+\S/gmu)?.length || 0;
      return (
        countVisibleMarkdownWords(freeBody) >= 120 &&
        paragraphs.length >= 5 &&
        /(cung|mệnh|thân|sao|đại vận|tuần|triệt)/iu.test(freeBody) &&
        /^Căn cứ từ lá số:[ \t]*\S.+$/mu.test(freeBody) &&
        /^Để tự đối chiếu[:,][ \t]*\S.+\?/mu.test(freeBody) &&
        premiumBullets >= 2
      );
    });
  const usesRigidTemplateLabels = /(\[Block Nội dung -|\*\*(?:Đọc nhanh|Lợi thế nổi bật|Điểm dễ vướng|Vì sao có nhận định này|Gợi ý thực tế):\*\*)/u.test(content);
  const hasClearPremiumValue =
    /Bản FULL 9 chương/iu.test(content) &&
    /lộ trình 12 tháng/iu.test(content) &&
    /kế hoạch 30\/90 ngày/iu.test(content) &&
    /3 câu hỏi với Cố vấn AI/iu.test(content);

  return (
    wordCount >= FREE_OVERVIEW_MIN_WORDS &&
    wordCount <= FREE_OVERVIEW_MAX_WORDS &&
    hasChartEvidence &&
    headingsMatch &&
    premiumHooks === 4 &&
    sectionsHaveNarrativeArc &&
    !usesRigidTemplateLabels &&
    hasClearPremiumValue &&
    /^# Luận giải miễn phí dành cho .+$/mu.test(content) &&
    content.includes("Đọc tiếp bản chuyên sâu") &&
    content.includes("Xem bản chuyên sâu khi bạn muốn tìm hiểu thêm.")
  );
}

export function isDisplayableFreeOverview(content: string) {
  if (isCompleteFreeOverview(content)) return true;
  const requiredHeadings = [
    "## 1. Năng lực thiên phú (Cung Mệnh)",
    "## 2. Phong cách kiếm tiền (Cung Tài Bạch)",
    "## 3. Môi trường làm việc lý tưởng (Cung Quan Lộc)",
  ];
  const wordCount = countVisibleMarkdownWords(content);
  const hasChartEvidence = /(cung|mệnh|thân|sao|đại vận|tuần|triệt)/iu.test(content);
  const fourthHeading = /^## 4\. Vận hạn năm \d{4} \(Năm .+\)$/mu.exec(content);
  const headingIndexes = [
    ...requiredHeadings.map((heading) => content.indexOf(heading)),
    fourthHeading?.index ?? -1,
  ];
  return (
    wordCount >= 760 &&
    wordCount <= 1250 &&
    hasChartEvidence &&
    (content.match(/🔒\s*Nâng cấp Premium để xem:/gu)?.length || 0) >= 4 &&
    (content.match(/\*\*(?:Đọc nhanh|Vì sao có nhận định này|Gợi ý thực tế):\*\*/gu)?.length || 0) >= 8 &&
    headingIndexes.every((index) => index >= 0) &&
    headingIndexes.every((index, position) => position === 0 || index > headingIndexes[position - 1])
  );
}

function clampScore(value: number) {
  return Math.max(35, Math.min(92, Math.round(value)));
}

function chartAge(chart: TuViChart) {
  return chart.input.viewYear - chart.solar.year;
}

function palaceByName(chart: TuViChart, name: string) {
  if (name === "Thân") {
    const thanName = chart.than?.replace("Thân cư ", "");
    return chart.palaces.find((item) => item.name === thanName);
  }
  return chart.palaces.find((item) => item.name === name);
}

function starsWithStates(chart: TuViChart, stars: string[], palaceName: string, fallback: string) {
  const palace = chart.palaces.find((item) => item.name === palaceName);
  if (!stars.length) return fallback;
  return stars
    .map((star) => {
      const state = palace?.starStates?.[star];
      return state ? `${star} (${state})` : star;
    })
    .join(", ");
}

function starSignalScore(chart: TuViChart, palaceNames: string[]) {
  let score = 64;
  for (const name of palaceNames) {
    const palace = palaceByName(chart, name);
    if (!palace) continue;
    const stars = [...palace.mainStars, ...palace.supportStars, ...palace.yearlyStars];
    for (const star of stars) {
      const state = palace.starStates?.[star];
      if (state === "M") score += 7;
      if (state === "V") score += 6;
      if (state === "Đ") score += 5;
      if (state === "H") score -= 8;
      if (GOOD_STAR_HINTS.some((hint) => star.includes(hint))) score += 2;
      if (RISK_STAR_HINTS.some((hint) => star.includes(hint))) score -= 3;
      if (star.startsWith("L.") && RISK_STAR_HINTS.some((hint) => star.includes(hint))) score -= 2;
      if (star.startsWith("L.") && GOOD_STAR_HINTS.some((hint) => star.includes(hint))) score += 2;
    }
  }
  return clampScore(score);
}

export function getDeepReadingScores(chart: TuViChart): DeepReadingScore[] {
  return [
    { key: "career", label: "Công việc", value: starSignalScore(chart, ["Mệnh", "Thân", "Quan Lộc", "Thiên Di"]) },
    { key: "money", label: "Tài chính", value: starSignalScore(chart, ["Tài Bạch", "Quan Lộc", "Phúc Đức"]) },
    { key: "love", label: "Tình cảm", value: starSignalScore(chart, ["Phu Thê", "Phụ Mẫu", "Huynh Đệ", "Tử Tức"]) },
    { key: "health", label: "Sức khỏe", value: starSignalScore(chart, ["Tật Ách", "Mệnh", "Thân"]) },
    { key: "year", label: "Vận năm", value: starSignalScore(chart, IMPORTANT_PALACES) },
  ];
}

export function getDeepReadingSummary(chart: TuViChart) {
  return {
    version: PAID_READING_VERSION,
    wordTarget: PAID_FULL_WORD_TARGET,
    viewerAddress: "bạn",
    age: chartAge(chart),
    viewYear: chart.input.viewYear,
    scores: getDeepReadingScores(chart),
  };
}

export type PaidReadingChapterOutput = {
  key: string;
  title: string;
  content: string;
  model: string;
  prompt: string;
  wordCount: number;
  maxTokens: number;
  formatGuarded: boolean;
};

export type PaidReadingGenerationProgress = {
  chapter: PaidReadingChapterOutput;
  completedChapters: PaidReadingChapterOutput[];
  totalChapters: number;
};

function paidReadingConcurrencyLimit(type: ReadingKey) {
  if (type !== "FULL") return 1;
  const configured = Number(process.env.PAID_READING_CHAPTER_CONCURRENCY || 1);
  return Math.max(1, Math.min(3, Number.isFinite(configured) ? Math.floor(configured) : 1));
}

function paidReadingPromptMeta(
  chart: TuViChart,
  type: ReadingKey,
  summary: ReturnType<typeof getDeepReadingSummary>,
  outputs: PaidReadingChapterOutput[],
  fallbackReason?: string,
) {
  return {
    strategy: PAID_READING_VERSION,
    promptVersion: PAID_READING_VERSION,
    ...(fallbackReason ? { fallback: true, reason: fallbackReason } : {}),
    wordTarget: type === "FULL" ? PAID_FULL_WORD_TARGET : "theo phạm vi mở khóa",
    maxTokensPerChapter: PAID_READING_CHAPTER_MAX_TOKENS,
    concurrency: paidReadingConcurrencyLimit(type),
    providerOrder: READING_PROVIDER_ORDER.join(","),
    chartEngineVersion: chart.engine?.version,
    chartEngineProfile: chart.engine?.starProfile,
    viewYear: chart.input.viewYear,
    viewerAddress: summary.viewerAddress,
    age: summary.age,
    scores: summary.scores,
    chapters: outputs.map((chapter) => ({
      key: chapter.key,
      title: chapter.title,
      model: chapter.model,
      wordCount: chapter.wordCount,
      maxTokens: chapter.maxTokens,
      formatGuarded: chapter.formatGuarded,
      prompt: chapter.prompt,
    })),
  };
}

export function buildPaidActionPlanContext(chapterContents: string[]) {
  const entries = chapterContents.map((content) => {
    const title = content.match(/^# (.+)$/m)?.[1]?.trim() || "Chương luận giải";
    const anchor = content.match(/^## (?:Mỏ neo|Điều đáng chú ý)\s*\n([\s\S]*?)(?=^## |(?![\s\S]))/m)?.[1]?.trim() || "";
    const body = content.split(/^(?:## Căn cứ từ lá số[ \t]*$|#{2,3} Tháng \d+)/mu, 1)[0];
    const prose = body.replace(/^#{1,6} .*$/gmu, "").trim().split(/\r?\n\s*\r?\n/u);
    const boldConclusions = Array.from(body.matchAll(/\*\*([^*]+)\*\*/g), (match) => match[1].trim());
    const points = Array.from(new Set([
      anchor || prose[0]?.slice(0, 500),
      anchor ? "" : prose.at(-1)?.slice(0, 500),
      ...boldConclusions.slice(0, 3),
    ].filter(Boolean)));
    return `### ${title}\n${points.map((point) => `- ${point}`).join("\n")}`;
  });
  return entries.join("\n\n").slice(0, 12_000);
}

export async function generateReadingWithProgress(
  chart: TuViChart,
  type: ReadingKey,
  scopeKey: string,
  onProgress?: (progress: PaidReadingGenerationProgress) => Promise<void> | void,
) {
  const focus = getFocusData(chart, type, scopeKey);
  const providerChart = chartForReadingProvider(chart);
  const chapters = paidReadingChapters(chart, type);
  const summary = getDeepReadingSummary(chart);
  const completedByIndex = new Array<PaidReadingChapterOutput | undefined>(chapters.length);

  const emitProgress = async (index: number, chapter: PaidReadingChapterOutput) => {
    completedByIndex[index] = chapter;
    await onProgress?.({
      chapter,
      completedChapters: completedByIndex.filter(Boolean) as PaidReadingChapterOutput[],
      totalChapters: chapters.length,
    });
  };

  const fallbackOutput = async (chapter: PaidReadingChapter, index: number, actionContext = "") => {
    const prompt = paidReadingChapterPrompt(chart, type, scopeKey, focus, chapter, index, chapters.length, actionContext);
    const content = fallbackChapterBody(chart, chapter, focus);
    const output: PaidReadingChapterOutput = {
      key: chapter.key,
      title: chapter.title,
      content,
      model: "template-fallback",
      prompt,
      wordCount: countWords(content),
      maxTokens: paidReadingMaxTokens(type, chapter),
      formatGuarded: false,
    };
    await emitProgress(index, output);
    return output;
  };

  const llmDisabled = isLlmDisabledForSmoke();
  if (llmDisabled || !hasExternalLlmProvider(READING_PROVIDER_ORDER)) {
    if (!llmDisabled && process.env.NODE_ENV === "production") throw new Error(READING_UNAVAILABLE);
    const outputs: PaidReadingChapterOutput[] = [];
    for (const [index, chapter] of chapters.entries()) {
      const actionContext = chapter.key === "action-plan"
        ? buildPaidActionPlanContext(outputs.map((output) => output.content))
        : "";
      outputs.push(await fallbackOutput(chapter, index, actionContext));
    }
    return {
      content: outputs.map((chapter) => chapter.content.trim()).join("\n\n"),
      model: "template-fallback",
      prompt: JSON.stringify(paidReadingPromptMeta(chart, type, summary, outputs, "no-provider")),
    };
  }

  let providerUnavailable = false;
  const generateChapter = async (chapter: PaidReadingChapter, index: number, actionContext = "") => {
    if (providerUnavailable) return null;
    const prompt = paidReadingChapterPrompt(providerChart, type, scopeKey, focus, chapter, index, chapters.length, actionContext);
    const maxTokens = paidReadingMaxTokens(type, chapter);
    let generated: Awaited<ReturnType<typeof generatePaidChapter>> = null;
    let chapterError: string | null = null;
    try {
      generated = await generatePaidChapter(prompt, maxTokens);
    } catch (error) {
      chapterError = error instanceof Error ? error.message : String(error);
    }
    if (!generated && !chapterError) {
      providerUnavailable = true;
      return null;
    }
    let generatedContent = generated?.content?.trim() || "";
    let hasCompleteContent = isCompletePaidChapter(generatedContent, chapter, chart);

    if (!hasCompleteContent) {
      try {
        const retryPrompt = generatedContent && type === "FULL"
          ? `${prompt}\n\nLần viết trước chưa đạt. Viết lại cả chương đủ độ dài và đúng dữ kiện; đối chiếu vị trí và lớp thời gian của từng sao trong phần căn cứ trước khi kết thúc.`
          : prompt;
        const retry = await generatePaidChapter(retryPrompt, maxTokens);
        if (!retry) {
          providerUnavailable = true;
          return null;
        }
        const retryContent = retry.content.trim();
        if (retryContent) {
          generated = retry;
          generatedContent = retryContent;
          hasCompleteContent = isCompletePaidChapter(retryContent, chapter, chart);
        }
      } catch (error) {
        chapterError = error instanceof Error ? error.message : String(error);
      }
    }

    const content = hasCompleteContent ? generatedContent : fallbackChapterBody(chart, chapter, focus);
    const output: PaidReadingChapterOutput = {
      key: chapter.key,
      title: chapter.title,
      content,
      model: hasCompleteContent
        ? generated!.model
        : generatedContent
          ? `${generated!.model} + format-guard`
          : chapterError
            ? "template-fallback + error-guard"
            : "template-fallback",
      prompt,
      wordCount: countWords(content),
      maxTokens,
      formatGuarded: !hasCompleteContent,
    };
    await emitProgress(index, output);
    return output;
  };

  const actionIndex = type === "FULL" ? chapters.findIndex((chapter) => chapter.key === "action-plan") : -1;
  const interpretationChapters = actionIndex >= 0 ? chapters.slice(0, actionIndex) : chapters;
  const outputs = await runReadingChapterTasks(
    interpretationChapters,
    paidReadingConcurrencyLimit(type),
    (chapter, index) => generateChapter(chapter, index),
  );

  if (!outputs.every((output) => output !== null)) throw new Error(READING_UNAVAILABLE);

  if (actionIndex >= 0) {
    const actionChapter = chapters[actionIndex];
    const actionContext = buildPaidActionPlanContext(outputs.map((output) => output.content));
    const actionOutput = await generateChapter(actionChapter, actionIndex, actionContext);
    if (!actionOutput) throw new Error(READING_UNAVAILABLE);
    outputs.push(actionOutput);
  }

  return {
    content: outputs.map((chapter) => chapter.content.trim()).join("\n\n"),
    model: Array.from(new Set(outputs.map((chapter) => chapter.model))).join(" + "),
    prompt: JSON.stringify(paidReadingPromptMeta(chart, type, summary, outputs)),
  };
}

export async function generateReading(chart: TuViChart, type: ReadingKey, scopeKey: string) {
  return generateReadingWithProgress(chart, type, scopeKey);
}

function compactStars(chart: TuViChart, palaceName: string, stars: string[], fallback: string, limit = 10) {
  if (!stars.length) return fallback;
  const palace = chart.palaces.find((item) => item.name === palaceName);
  const visible = stars.slice(0, limit).map((star) => {
    const state = palace?.starStates?.[star];
    return state ? `${star} (${state})` : star;
  });
  const remaining = stars.length - visible.length;
  return remaining > 0 ? `${visible.join(", ")} + ${remaining} sao khác` : visible.join(", ");
}

function compactImportantPalaces(chart: TuViChart) {
  return IMPORTANT_PALACES.map((name) => {
    const palace = palaceByName(chart, name);
    if (!palace) return `${name}: chưa xác định`;
    return `${name}: cung ${palace.name} tại ${palace.branch}; chính tinh ${compactStars(chart, palace.name, palace.mainStars, "vô chính diệu", 5)}; phụ tinh ${compactStars(chart, palace.name, palace.supportStars, "không nổi bật", 8)}; sao lưu ${compactStars(chart, palace.name, palace.yearlyStars, "không nổi bật", 7)}; vòng ${palace.lifecycle}`;
  }).join("\n");
}

function compactDecadeContext(chart: TuViChart) {
  const currentAge = chartAge(chart);
  const current = chart.daiVan.find((period) => {
    const [start, end] = period.range.split("-").map(Number);
    return currentAge >= start && currentAge <= end;
  });
  const allPeriods = chart.daiVan.map((period) => `${period.range} tuổi: ${period.palace} (${period.branch})`).join("; ");
  return {
    currentAge,
    currentPalace: current?.palace,
    currentYearIndex: current && currentAge - Number(current.range.split("-")[0]) + 1,
    current: current ? `${current.range} tuổi tại cung ${current.palace} (${current.branch})` : "không xác định",
    allPeriods,
  };
}

function focusedPalaceNames(chart: TuViChart, type: ReadingKey, scopeKey: string) {
  const names = new Set<string>(["Mệnh"]);
  const thanName = chart.than?.replace("Thân cư ", "");
  if (thanName) names.add(thanName);

  const focusPalace = chart.palaces.find((item) => item.name === scopeKey || item.branch === scopeKey);
  if (focusPalace) names.add(focusPalace.name);

  const majorPeriod = chart.daiVan.find((period) => period.range === scopeKey);
  if (majorPeriod) names.add(majorPeriod.palace);

  if (type === "PALACE") {
    ["Quan Lộc", "Tài Bạch", "Phu Thê", "Tật Ách", "Thiên Di"].forEach((name) => names.add(name));
  }
  if (type === "DAI_VAN" || type === "TIEU_VAN") {
    ["Quan Lộc", "Tài Bạch", "Phúc Đức", "Tật Ách", "Thiên Di"].forEach((name) => names.add(name));
  }
  if (type === "NGUYET_VAN" || type === "NHAT_VAN") {
    ["Quan Lộc", "Tài Bạch", "Phu Thê", "Tật Ách"].forEach((name) => names.add(name));
  }

  return Array.from(names).filter(Boolean).slice(0, 8);
}

function compactFocusedPalaceContext(chart: TuViChart, type: ReadingKey, scopeKey: string) {
  return focusedPalaceNames(chart, type, scopeKey)
    .map((name) => {
      const palace = palaceByName(chart, name);
      if (!palace) return `${name}: chưa xác định`;
      const labels = [palace.isMenh ? "Mệnh" : "", palace.isThan ? "Thân" : ""].filter(Boolean).join(", ");
      return [
        `${name}: cung ${palace.name}${labels ? ` [${labels}]` : ""} tại ${palace.branch}`,
        `đại vận ${palace.ageRange}`,
        `vòng ${palace.lifecycle}`,
        `chính tinh ${compactStars(chart, palace.name, palace.mainStars, "vô chính diệu", 5)}`,
        `phụ tinh nổi bật ${compactStars(chart, palace.name, palace.supportStars, "không nổi bật", 7)}`,
        `sao lưu ${compactStars(chart, palace.name, palace.yearlyStars, "không nổi bật", 5)}`,
      ].join("; ");
    })
    .join("\n");
}

function compactFocusedChartContext(chart: TuViChart, type: ReadingKey, scopeKey: string, focus: ReturnType<typeof getFocusData>) {
  const decade = compactDecadeContext(chart);
  return `Dữ liệu trọng tâm đã rút gọn:
- Người xem: ${chart.input.fullName}; giới tính: ${chart.input.gender === "female" ? "Nữ" : "Nam"}; năm xem: ${chart.input.viewYear}; tuổi xem: ${decade.currentAge}.
- Mệnh/Thân/Cục: ${chart.menh} / ${chart.than} / ${chart.cuc}; bản mệnh: ${chart.banMenh}; âm dương: ${chart.amDuong}; đại vận hiện tại: ${decade.current}.
- Trọng tâm mở khóa: ${focus.title}.
- Bằng chứng bắt buộc phải dùng:
  - ${focus.evidence.join("\n  - ")}

Cung liên quan cần đối chiếu:
${compactFocusedPalaceContext(chart, type, scopeKey)}

Tóm tắt engine:
- ${chart.summary.join("\n- ")}`;
}

const MONTH_READING_THEMES = [
  "khởi động kế hoạch và kiểm tra nền tảng",
  "dòng tiền, cam kết và nhịp chi tiêu",
  "quan hệ hợp tác, giao tiếp và gia đình",
  "hồ sơ, nhà cửa hoặc việc cần sắp xếp lại",
  "công việc, vai trò và sức bền khi chịu áp lực",
  "đi lại, gặp người ngoài và cách mở rộng quan hệ",
  "sức khỏe tinh thần, giấc ngủ và nhịp nghỉ",
  "tích lũy, đầu tư nhỏ và kiểm soát rủi ro tiền bạc",
  "học hỏi, truyền thông và xử lý hiểu nhầm",
  "trách nhiệm gia đình, việc hậu trường và cảm giác an toàn",
  "đánh giá thành quả, quan hệ cấp trên hoặc khách hàng",
  "tổng kết năm, thu gọn việc dở và chuẩn bị chu kỳ mới",
];

const MONTH_READING_SLOWDOWNS = [
  "đừng mở quá nhiều đầu việc trong tháng đầu năm; hãy kiểm tra lại mục tiêu, lịch làm việc và người chịu trách nhiệm trước",
  "chậm lại với khoản chi lớn, khoản vay, lời hứa góp vốn hoặc quyết định mua sắm theo cảm xúc",
  "tránh trả lời vội trong hợp tác và gia đình; điều cần chậm là lời nói dễ làm người khác hiểu sai",
  "đừng xử lý chuyện nhà cửa, hồ sơ, giấy tờ hoặc việc nền tảng bằng tâm thế đối phó; thiếu một giấy nhỏ cũng dễ kéo dài",
  "giảm nhận thêm việc nếu lịch hiện tại đã kín hoặc bạn thường phải làm bù",
  "đi lại, gặp gỡ, ký hẹn hoặc mở rộng quan hệ cần có lịch rõ; tránh cả nể rồi nhận quá tay",
  "để lại những cuộc trao đổi khó vào lúc bạn có đủ thời gian và sự tập trung",
  "đừng để ý muốn sinh lời nhanh làm lỏng kỷ luật tiền; khoản nhỏ vẫn cần nguyên tắc rõ",
  "tránh phát ngôn khi chưa kiểm chứng; hiểu nhầm nhỏ có thể làm mất thời gian sửa lại",
  "chậm lại với trách nhiệm gia đình hoặc việc hậu trường không thuộc phần mình; cần ranh giới rõ",
  "đừng tăng tốc chỉ vì đã có vài tín hiệu tốt; hãy đo thành quả, phản hồi và nguồn lực còn lại trước",
  "tránh ôm việc dở sang chu kỳ mới; điều cần chậm là ham mở thêm trong khi việc cũ chưa khép",
];

const MONTH_READING_LEVERAGES = [
  "chọn một việc nền tảng để bắt đầu ngay, đặt mốc kiểm tra sau 7 ngày và bỏ bớt việc phụ",
  "rà lại dòng tiền, tách khoản bắt buộc với khoản linh hoạt, rồi đặt một giới hạn chi rõ cho tháng",
  "dùng tháng này để nói rõ kỳ vọng, phân vai và điều kiện hợp tác; việc càng rõ càng đỡ hao sức",
  "dọn một hồ sơ, một góc nhà hoặc một quy trình cũ để tạo cảm giác đứng vững hơn",
  "ưu tiên việc có tác động lớn nhất tới vị trí công việc, nhưng chia nhỏ để không tiêu hao sức khỏe",
  "gặp đúng người, đi đúng việc, ghi lại kết quả sau mỗi cuộc hẹn để biết quan hệ nào đáng đầu tư tiếp",
  "đặt giờ dừng việc và theo dõi xem mình có nghỉ đúng giờ trong vài ngày liên tiếp",
  "xem lại khoản đang để dành và điều kiện cần hiểu trước khi bỏ tiền vào một việc mới",
  "viết lại thông điệp, học một kỹ năng giao tiếp hoặc làm rõ điều từng bị hiểu sai",
  "giải quyết một việc gia đình/hậu trường còn treo, nhưng đặt giới hạn thời gian và trách nhiệm",
  "tổng kết điều đã làm được, xin phản hồi từ người quan trọng và chọn một điểm tăng tốc có kiểm chứng",
  "chốt việc cũ, thanh lọc cam kết, chuẩn bị lịch và nguồn lực cho ba tháng đầu chu kỳ sau",
];

const PAID_PALACE_GROUPS: Record<string, string[]> = {
  overview: ["Mệnh", "Quan Lộc", "Tài Bạch"],
  "menh-than": ["Mệnh", "Thân", "Phúc Đức"],
  career: ["Quan Lộc", "Thiên Di", "Nô Bộc"],
  money: ["Tài Bạch", "Điền Trạch", "Quan Lộc"],
  relationship: ["Phu Thê", "Phúc Đức", "Phụ Mẫu", "Tử Tức"],
  health: ["Tật Ách", "Phúc Đức", "Mệnh"],
  "yearly-months": ["Quan Lộc", "Tài Bạch", "Thiên Di"],
};
const PAID_INTERPRETATION_RULES = loadInterpretationRules();

function paidPalaceNotes(chart: TuViChart, name: string, yearOnly: boolean) {
  const palace = palaceByName(chart, name);
  if (!palace) return null;
  const rule = yearOnly
    ? PAID_INTERPRETATION_RULES.find(({ pattern }) => pattern.kind === "fate" && pattern.fate === "yearly"
      && pattern.palace === palace.name && palace.yearlyStars.length > 0)
    : PAID_INTERPRETATION_RULES.find(({ pattern }) => pattern.kind === "main-star-palace" &&
    pattern.palace === palace.name && palace.mainStars.includes(pattern.star))
    || PAID_INTERPRETATION_RULES.find(({ pattern }) => pattern.kind === "support-group" &&
      pattern.palace === palace.name && pattern.stars.some((star) => palace.supportStars.includes(star)));
  const supportingStars = rule?.pattern.kind === "support-group"
    ? rule.pattern.stars.filter((star) => palace.supportStars.includes(star)).slice(0, 3)
    : [];
  const stars = yearOnly ? palace.yearlyStars : palace.mainStars.filter((star) => star !== "Vô chính diệu");
  const evidence = yearOnly
    ? `Cung ${palace.name}${stars.length ? ` có sao của năm ${stars.slice(0, 3).join(", ")}` : " chưa có sao của năm để nêu nhận định riêng"}.`
    : `Cung ${palace.name} ở ${palace.branch}${stars.length ? ` có ${stars.join(", ")}` : " không có sao chính tại cung"}.${supportingStars.length ? ` Dùng thêm ${supportingStars.join(", ")} để đọc phần này.` : ""}`;
  return { palace: palace.name, rule, evidence };
}

function getFocusData(chart: TuViChart, type: ReadingKey, scopeKey: string) {
  const palace = chart.palaces.find((item) => item.name === scopeKey || item.branch === scopeKey);
  if (palace) {
    return {
      title: `${palace.name} tại ${palace.branch}`,
      evidence: [
        `Chính tinh: ${starsWithStates(chart, palace.mainStars, palace.name, "không có")}`,
        `Phụ tinh: ${starsWithStates(chart, palace.supportStars, palace.name, "bình hòa")}`,
        `Lưu niên: ${starsWithStates(chart, palace.yearlyStars, palace.name, "không nổi bật")}`,
        `Vòng trường sinh: ${palace.lifecycle}`,
      ],
    };
  }

  const decade = compactDecadeContext(chart);
  const majorPeriod = chart.daiVan.find((period) => period.range === scopeKey);
  if (majorPeriod) {
    const periodPalace = chart.palaces.find((item) => item.name === majorPeriod.palace);
    return {
      title: `Đại vận ${majorPeriod.range} tuổi tại cung ${majorPeriod.palace}`,
      evidence: [
        `Giai đoạn: ${majorPeriod.range} tuổi`,
        `Cung đại vận: ${majorPeriod.palace} tại ${majorPeriod.branch}`,
        `Chính tinh: ${periodPalace ? starsWithStates(chart, periodPalace.mainStars, periodPalace.name, "vô chính diệu") : "đang cập nhật"}`,
        `Phụ tinh: ${periodPalace ? starsWithStates(chart, periodPalace.supportStars, periodPalace.name, "không nổi bật") : "đang cập nhật"}`,
        `Sao lưu năm: ${periodPalace ? starsWithStates(chart, periodPalace.yearlyStars, periodPalace.name, "không nổi bật") : "không nổi bật"}`,
      ],
    };
  }

  const minorYear = scopeKey.match(/^tieu-(\d{4})$/)?.[1];
  if (minorYear) {
    const year = Number(minorYear);
    const age = year - chart.solar.year;
    const period = chart.daiVan.find((item) => {
      const [start, end] = item.range.split("-").map(Number);
      return age >= start && age <= end;
    });
    return {
      title: `Tiểu vận năm ${year}`,
      evidence: [
        `Năm tiểu vận: ${year}, tuổi ${age}`,
        period ? `Nền đại vận: ${period.range} tuổi tại cung ${period.palace}` : "Nền đại vận: chưa xác định",
        `Năm xem gốc: ${chart.input.viewYear}`,
        `Mệnh/Thân: ${chart.menh} / ${chart.than}`,
        `Sao lưu niên cần xét: L.Thái Tuế, L.Lộc Tồn, L.Kình Dương, L.Đà La, L.Tang Môn, L.Bạch Hổ nếu có trong JSON`,
      ],
    };
  }

  const monthlyScope = scopeKey.match(/^(\d{4})-(\d{2})$/);
  if (monthlyScope) {
    return {
      title: `Nguyệt vận tháng ${Number(monthlyScope[2])} năm ${monthlyScope[1]}`,
      evidence: [
        `Tháng cần luận: ${monthlyScope[2]}/${monthlyScope[1]}`,
        `Nền năm xem: ${chart.input.viewYear}`,
        `Mệnh/Thân/Cục: ${chart.menh} / ${chart.than} / ${chart.cuc}`,
        `Cung trọng yếu cần đối chiếu: Mệnh, Quan Lộc, Tài Bạch, Phu Thê, Tật Ách, Thiên Di`,
      ],
    };
  }

  if (/^\d{4}-\d{2}-\d{2}$/.test(scopeKey) || scopeKey === "today") {
    return {
      title: `Nhật vận cá nhân hóa ${scopeKey}`,
      evidence: [
        `Ngày cần luận: ${scopeKey}`,
        `Năm xem của lá số: ${chart.input.viewYear}`,
        `Tuổi/năm sinh: ${chart.canChi.year}`,
        `Mệnh/Thân/Cục: ${chart.menh} / ${chart.than} / ${chart.cuc}`,
        `Khi luận ngày phải dùng dữ liệu xem ngày đã tính ở UI nếu có, và đối chiếu Mệnh/Thân/vận năm trong JSON`,
      ],
    };
  }

  return {
    title: `${FEATURE_PRICES[type].label} - ${scopeKey}`,
    evidence: [
      `Mệnh: ${chart.menh}`,
      `Thân: ${chart.than}`,
      `Cục: ${chart.cuc}`,
      `Cân lượng cốt: ${chart.boneWeight?.label || "đang cập nhật"}`,
      `Lai nhân: ${chart.laiNhan || "đang cập nhật"}`,
      `Âm dương: ${chart.amDuong}`,
      `Đại vận hiện tại: ${decade.current}`,
    ],
  };
}

export function buildInstantFreeOverview(chart: TuViChart) {
  return buildFreeOverviewFromInterpretationRules(chart);
}

type FreeOverviewBlockMap = Partial<Record<FreeOverviewBlockKey, string>>;

const OLD_FREE_OVERVIEW_LABELS = /(?:Đọc nhanh|Lợi thế nổi bật|Điểm dễ vướng|Vì sao có nhận định này|Gợi ý thực tế|\[Block Nội dung\])/iu;

function freeOverviewSectionHeading(key: FreeOverviewBlockKey, chart: TuViChart) {
  const headings: Record<FreeOverviewBlockKey, string> = {
    intro: `# Luận giải miễn phí dành cho ${chart.input.fullName}`,
    section_1: "## 1. Năng lực thiên phú (Cung Mệnh)",
    section_2: "## 2. Phong cách kiếm tiền (Cung Tài Bạch)",
    section_3: "## 3. Môi trường làm việc lý tưởng (Cung Quan Lộc)",
    section_4: `## 4. Vận hạn năm ${chart.input.viewYear} (Năm ${chart.input.viewYear === 2026 ? "Bính Ngọ" : chart.input.viewYear})`,
  };
  return headings[key];
}

export function splitFreeOverviewBlocks(content: string): { blocks: Record<FreeOverviewBlockKey, string>; finalCta: string } {
  const matches = Array.from(content.matchAll(/^##\s+([1-4])\.\s+.+$/gmu));
  const finalCtaIndex = content.search(/^##\s+Đọc tiếp bản chuyên sâu\s*$/mu);
  const sectionStart = matches[0]?.index ?? (finalCtaIndex >= 0 ? finalCtaIndex : content.length);
  const blocks: Record<FreeOverviewBlockKey, string> = {
    intro: content.slice(0, sectionStart).trim(),
    section_1: "",
    section_2: "",
    section_3: "",
    section_4: "",
  };

  matches.forEach((match, index) => {
    const key = `section_${match[1]}` as FreeOverviewBlockKey;
    const start = match.index ?? 0;
    const nextSection = matches[index + 1]?.index ?? content.length;
    const end = finalCtaIndex >= 0 && finalCtaIndex > start ? Math.min(nextSection, finalCtaIndex) : nextSection;
    blocks[key] = content.slice(start, end).trim();
  });

  return {
    blocks,
    finalCta: finalCtaIndex >= 0 ? content.slice(finalCtaIndex).trim() : "",
  };
}

export function assembleFreeOverviewContent(fallbackContent: string, llmBlocks: FreeOverviewBlockMap = {}) {
  const fallback = splitFreeOverviewBlocks(fallbackContent);
  const parts = FREE_OVERVIEW_BLOCK_KEYS
    .map((key) => (llmBlocks[key]?.trim() ? llmBlocks[key]!.trim() : fallback.blocks[key]))
    .filter(Boolean);
  if (fallback.finalCta) parts.push(fallback.finalCta);
  return parts.join("\n\n").trim();
}

function freeOverviewBlockBudget(key: FreeOverviewBlockKey, draft: ReturnType<typeof splitFreeOverviewBlocks>) {
  const draftWords = FREE_OVERVIEW_BLOCK_KEYS.reduce((total, item) => total + countVisibleMarkdownWords(draft.blocks[item]), 0);
  // Reserve each block's share so individually valid rewrites also fit when assembled.
  return Math.floor((FREE_OVERVIEW_MAX_WORDS - countVisibleMarkdownWords(draft.finalCta))
    * countVisibleMarkdownWords(draft.blocks[key]) / draftWords);
}

export function isCompleteFreeOverviewBlock(key: FreeOverviewBlockKey, chart: TuViChart, content: string) {
  const wordCount = countVisibleMarkdownWords(content);
  const draft = splitFreeOverviewBlocks(buildInstantFreeOverview(chart));
  if (wordCount > freeOverviewBlockBudget(key, draft)) return false;
  if (OLD_FREE_OVERVIEW_LABELS.test(content)) return false;
  if (/[\[\]]/u.test(content)) return false;
  if (key === "intro") {
    return content.includes(freeOverviewSectionHeading("intro", chart)) && wordCount >= 70 && wordCount <= 180 && !/^##\s+/mu.test(content);
  }

  const exactHeading = freeOverviewSectionHeading(key, chart);
  const escapedHeading = exactHeading.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  const headingPattern = new RegExp(`^${escapedHeading}\\s*$`, "mu");
  const premiumMatches = content.match(/^🔒\s*Nâng cấp Premium để xem:\s*$/gmu) || [];
  const h2Matches = content.match(/^##\s+.+$/gmu) || [];
  const [, premiumTail = ""] = content.split(/^🔒\s*Nâng cấp Premium để xem:\s*$/mu);
  const premiumBullets = premiumTail.match(/^[-*]\s+.+$/gmu)?.length ?? 0;
  const bodyBeforePremium = content.split(/^🔒\s*Nâng cấp Premium để xem:\s*$/mu)[0]?.replace(/^##\s+.+$/mu, "") || "";
  const paragraphCount = bodyBeforePremium.split(/\n\s*\n/u).map((part) => part.trim()).filter(Boolean).length;
  const bodyWords = countVisibleMarkdownWords(bodyBeforePremium);
  return headingPattern.test(content)
    && h2Matches.length === 1
    && premiumMatches.length === 1
    && premiumBullets >= 2
    && paragraphCount >= 5
    && /^Căn cứ từ lá số:[ \t]*\S.+$/mu.test(bodyBeforePremium)
    && /^Để tự đối chiếu[:,][ \t]*\S.+\?/mu.test(bodyBeforePremium)
    && bodyWords >= 120
    && wordCount <= 420;
}

function readingVoiceBrief(includeExample = true) {
  return `Gọi người đọc là “bạn” và diễn đạt trực tiếp, không tự xưng hay dùng danh xưng “thầy”, “con”. Dùng giọng điềm đạm và nói thẳng vào chuyện chính ngay câu đầu: bạn là người thế nào, thường phản ứng ra sao hoặc có xu hướng gặp chuyện gì trong lĩnh vực đang luận. Sau đó nói hệ quả dễ thấy nếu xu hướng đó lặp lại. Chọn một tình huống cụ thể có căn cứ, tránh viết thành bài tập tự phát triển.
Không khen xã giao, không dùng “năng lượng”, “bản đồ độc bản”, “khai mở”, “chất liệu”, “giữ nhịp”, “tỏa sáng”, “bản lề”, “hố đen tài chính”. Không viết kiểu “bạn mạnh mẽ nhưng đôi khi yếu lòng”. Không bịa trải nghiệm, nghề, thu nhập, tình trạng hôn nhân hoặc sự kiện quá khứ của bạn. Không dùng nỗi sợ hay giấu lời khuyên hữu ích để ép mua.
Viết văn xuôi, mỗi đoạn 1-3 câu. Với công việc, nói rõ vai trò hợp và chuyện dễ xảy ra khi được giao quyền hoặc khi quyền hạn mơ hồ. Với tiền bạc, nói nguồn thu dễ phát triển và tình huống dễ phát sinh chi. Với vận năm, nói chuyển biến có căn cứ từ dữ kiện của năm, dùng “dễ”, “có thể” hoặc nêu điều kiện xảy ra. Đại vận chỉ là bối cảnh mười năm. Chỉ nêu tháng hoặc thời điểm khi bản nháp có dữ kiện tương ứng. Tránh khẳng định chắc chắn biến cố.
Mỗi đoạn cần thêm một ý: nhận định, chuyện dễ gặp hoặc hệ quả. ${includeExample ? "Chẳng hạn, thay vì nói “bạn có tố chất lãnh đạo”, hãy nói “khi việc chung bị kẹt, bạn dễ là người chia lại phần việc. Nếu ai cũng chờ bạn chốt, cuối cùng bạn có thể thành người phải theo cả những việc mình đã giao”. Chỉ dùng ví dụ này nếu dữ kiện phù hợp. " : ""}Bỏ câu nào có thể đem nguyên sang hầu hết lá số mà vẫn đúng, và đừng mở mọi đoạn bằng “điều đáng chú ý” hay “lá số cho thấy”.
`;
}

function blockStyleBrief() {
  return `${readingVoiceBrief()}
Giữ riêng đoạn “Căn cứ từ lá số:” và đoạn “Để tự đối chiếu:” chứa đúng một câu hỏi. Chỉ dùng sao, cung và trạng thái đã được cung cấp. Giữ offer thật gồm Bản FULL 9 chương, lộ trình 12 tháng, kế hoạch 30/90 ngày, 3 câu hỏi với Cố vấn AI, mua một lần và đọc lại.`;
}

function buildFreeOverviewBlockPrompt(chart: TuViChart, key: FreeOverviewBlockKey, draftBlock: string, wordBudget: number) {
  const evidence = formatChartEvidence(buildChartEvidenceProfile(chart));
  const targetWords = Math.min(wordBudget, key === "intro" ? 95 : 220);
  const heading = freeOverviewSectionHeading(key, chart);
  const sectionRule = key === "intro"
    ? "Chỉ viết phần mở đầu. Không viết heading cấp 2, không viết premium hook. Giữ đúng tiêu đề H1 và các dòng hồ sơ nếu có trong bản nháp."
    : "Chỉ viết đúng một mục theo heading đã cho. Giữ đúng 1 dòng “🔒 Nâng cấp Premium để xem:” và ít nhất 2 bullet ngay sau đó. Không viết sang mục khác, không viết CTA cuối.";

  return `Hãy viết lời luận tử vi trực tiếp cho người đọc Lá Số Tinh Hoa dựa trên mục và dữ kiện được giao.

${blockStyleBrief()}

BLOCK CẦN VIẾT: ${key}
HEADING BẮT BUỘC: ${heading}
ĐỘ DÀI: khoảng ${targetWords} từ cho toàn phần, kể cả tiêu đề và các dòng hồ sơ hoặc gạch đầu dòng. Tối đa ${wordBudget} từ.
QUY TẮC BLOCK: ${sectionRule}

Dữ kiện lá số để kiểm chứng, không cần dùng hết:
${evidence}

BẢN NHÁP HỢP LỆ ĐANG HIỂN THỊ NHANH:
---
${draftBlock}
---

Hãy viết lại block trên tự nhiên hơn, có cảm giác chuyên gia đang nói riêng với người xem. Giữ nguyên ý chính và offer Premium thật. Trả về duy nhất Markdown của block này.`;
}

function normalizeFreeOverviewBlockOutput(key: FreeOverviewBlockKey, chart: TuViChart, content: string, draftBlock: string, wordBudget: number) {
  let normalized = content.trim().replace(/\n{3,}/gu, "\n\n");
  const expectedHeading = freeOverviewSectionHeading(key, chart);

  if (key === "intro") {
    const draftHeader = draftBlock.split(/\n\s*\n/u)[0]?.trim() || expectedHeading;
    normalized = normalized.replace(/^##\s+.+$/gmu, "").trim();
    if (!normalized.includes(expectedHeading)) normalized = `${draftHeader}\n\n${normalized}`.trim();
    if (countVisibleMarkdownWords(normalized) <= wordBudget) return normalized;

    const paragraphs = normalized.split(/\n\s*\n/u);
    while (paragraphs.length > 1 && countVisibleMarkdownWords(paragraphs.join("\n\n")) > wordBudget) paragraphs.pop();
    return paragraphs.join("\n\n").replace(/\n+(?:---|\*\*\*|___)\s*$/u, "").trim();
  }

  const firstH2 = normalized.match(/^##\s+.+$/mu)?.[0];
  if (firstH2) normalized = normalized.replace(firstH2, expectedHeading);
  else normalized = `${expectedHeading}\n\n${normalized}`;

  const draftPremiumIndex = draftBlock.search(/^🔒\s*Nâng cấp Premium để xem:\s*$/mu);
  const draftPremium = draftPremiumIndex >= 0 ? draftBlock.slice(draftPremiumIndex).trim() : "";
  const premiumIndex = normalized.search(/^🔒\s*Nâng cấp Premium để xem:\s*$/mu);
  if (draftPremium && premiumIndex < 0) {
    normalized = `${normalized}\n\n${draftPremium}`;
  } else if (draftPremium) {
    const premiumTail = normalized.slice(premiumIndex);
    const bulletCount = premiumTail.match(/^[-*]\s+.+$/gmu)?.length || 0;
    if (bulletCount < 2) normalized = `${normalized.slice(0, premiumIndex).trim()}\n\n${draftPremium}`;
  }

  return normalized.trim().replace(/\n{3,}/gu, "\n\n");
}

export async function generateFreeOverviewBlock(chart: TuViChart, key: FreeOverviewBlockKey) {
  const fallbackContent = buildInstantFreeOverview(chart);
  const draft = splitFreeOverviewBlocks(fallbackContent);
  const draftBlock = draft.blocks[key];
  const fallback = { content: draftBlock, model: "interpretation-rules-v2" };
  if (isLlmDisabledForSmoke() || !hasExternalLlmProvider(READING_PROVIDER_ORDER) || !draftBlock) return fallback;

  const providerChart = chartForReadingProvider(chart);
  const providerDraft = key === "intro"
    ? splitFreeOverviewBlocks(buildInstantFreeOverview(providerChart)).blocks.intro
    : draftBlock;
  const wordBudget = freeOverviewBlockBudget(key, draft);
  const normalize = (text: string) => normalizeFreeOverviewBlockOutput(
    key,
    chart,
    key === "intro" ? text.replaceAll(READING_SUBJECT, chart.input.fullName) : text,
    draftBlock,
    wordBudget,
  );
  const routed = await generateWithLlmRouter({
    prompt: buildFreeOverviewBlockPrompt(providerChart, key, providerDraft, wordBudget),
    temperature: 0.42,
    maxTokens: key === "intro" ? 700 : 1200,
    providerOrder: [...READING_PROVIDER_ORDER],
    groqModel: READING_GROQ_MODEL,
    attemptsPerProvider: 1,
    timeoutMs: key === "intro" ? 14_000 : 18_000,
    accept: (candidate) => isCompleteFreeOverviewBlock(key, chart, normalize(candidate.text)),
  });

  if (routed) {
    const normalized = normalize(routed.text);
    if (isCompleteFreeOverviewBlock(key, chart, normalized)) return { content: normalized, model: routed.model };
  }
  return fallback;
}

export async function generateFreeOverview(chart: TuViChart) {
  const fallbackContent = buildInstantFreeOverview(chart);
  const fallback = { content: fallbackContent, model: "interpretation-rules-v2" };
  if (isLlmDisabledForSmoke() || !hasExternalLlmProvider(READING_PROVIDER_ORDER)) return fallback;

  const llmBlocks: FreeOverviewBlockMap = {};
  const models = new Set<string>();

  for (const key of FREE_OVERVIEW_BLOCK_KEYS) {
    const generated = await generateFreeOverviewBlock(chart, key);
    if (generated.model === "interpretation-rules-v2") return fallback;
    llmBlocks[key] = generated.content;
    models.add(generated.model);
  }

  const content = assembleFreeOverviewContent(fallbackContent, llmBlocks);
  if (!isCompleteFreeOverview(content)) return fallback;
  return { content, model: Array.from(models).join("+") || "llm-blocks" };
}

export function paidReadingChapters(chart: TuViChart, type: ReadingKey): PaidReadingChapter[] {
  const year = chart.input.viewYear;

  if (type !== "FULL") {
    const scopeTitles: Record<ReadingKey, { title: string; instruction: string; targetWords: string }> = {
      FULL: { title: "Luận giải toàn bộ", instruction: "", targetWords: "" },
      PALACE: {
        title: "Luận sâu theo từng cung",
        instruction:
          "Viết như một bài tư vấn riêng cho cung đang mở. Giải thích cung/sao bằng lời đời thường, dễ hiểu cho người lớn tuổi, nhưng vẫn nêu bằng chứng tử vi khi cần. Tập trung vào ý nghĩa thực tế, điểm nên phát huy và điều cần tránh.",
        targetWords: "650-950 từ",
      },
      DAI_VAN: {
        title: "Luận giai đoạn đại vận",
        instruction:
          "Viết về giai đoạn 10 năm đang mở khóa: bối cảnh, cơ hội, áp lực và việc nên ưu tiên. Nói rõ đây là định hướng dài hạn, không kết luận cứng.",
        targetWords: "750-1100 từ",
      },
      TIEU_VAN: {
        title: "Luận tiểu vận",
        instruction:
          "Viết về năm đang mở khóa trong nền đại vận 10 năm: trọng tâm năm, cơ hội thực tế, áp lực cần chú ý, việc nên làm theo quý và cách đọc năm này trong bối cảnh dài hạn.",
        targetWords: "650-950 từ",
      },
      NGUYET_VAN: {
        title: "Luận nguyệt vận",
        instruction:
          "Viết về tháng đang mở khóa: trọng tâm tháng, công việc, tài chính, tình cảm/gia đình, sức khỏe/tinh thần và việc nên tránh. Bám vào dữ kiện lá số, sao lưu/vận hạn và lịch ngày nếu có.",
        targetWords: "500-800 từ",
      },
      NHAT_VAN: {
        title: "Luận nhật vận cá nhân hóa",
        instruction:
          "Viết về ngày đang xem theo lá số cá nhân: mức thuận lợi, việc hợp để làm, việc nên chậm lại, giờ/nhịp hành động nên ưu tiên. Giữ giọng mềm, thực tế, không hù dọa.",
        targetWords: "350-550 từ",
      },
    };
    const config = scopeTitles[type];
    return [
      {
        key: "focused-reading",
        title: config.title,
        requiredSections: ["Tóm tắt dễ hiểu", "Dữ kiện tử vi đã dùng", "Luận giải theo đời sống", "Điều cần lưu ý", "Gợi ý nên làm"],
        instruction: config.instruction,
        targetWords: config.targetWords,
      },
    ];
  }

  return [
    {
      key: "overview",
      title: "Chương 1: Tổng quan lá số",
      requiredSections: ["Căn cứ từ lá số"],
      instruction: "Tìm một nét chung nối cách bạn quyết định, làm việc và dùng nguồn lực. Mở bằng lúc người đọc dễ nhận ra nét ấy ở mình. Đào sâu chỗ các mặt hỗ trợ nhau và chỗ chúng có thể kéo theo hai hướng khác nhau.",
      targetWords: "550-800 từ",
    },
    {
      key: "menh-than",
      title: "Chương 2: Mệnh, Thân và khí chất cốt lõi",
      requiredSections: ["Căn cứ từ lá số"],
      instruction: "Đọc Mệnh và Thân cùng nhau để hiểu cách bạn phản ứng khi tự chọn và khi phải chịu trách nhiệm. Lấy một lựa chọn hoặc một cuộc bất đồng cụ thể để giải thích hai cung có thể biểu hiện khác nhau ra sao khi hoàn cảnh đổi.",
      targetWords: "650-950 từ",
    },
    {
      key: "twelve-palaces",
      title: "Chương 3: 12 cung trọng yếu",
      requiredSections: ["Căn cứ từ lá số"],
      instruction: "Luận đủ 12 cung theo những chuyện liên quan với nhau. Ví dụ, chuyện việc làm, đi ra ngoài và chỗ ở có thể nằm trong cùng một quyết định. Mỗi cung cần có ý riêng trong mạch đó. Dùng vài tiêu đề đời thường nếu giúp định hướng chương dài. Cung vô chính diệu cần đọc ở thế liên quan, không tự suy ra thiếu hụt.",
      targetWords: "850-1200 từ",
    },
    {
      key: "career",
      title: "Chương 4: Công việc và định hướng sự nghiệp",
      requiredSections: ["Căn cứ từ lá số"],
      instruction: "Trả lời hai câu người đọc thật sự quan tâm: mình hợp làm loại việc nào, và vì sao có chỗ mình làm rất tốt còn chỗ khác cứ bị hụt sức? Nêu hai kiểu công việc cụ thể bằng việc làm hằng tuần, lấy bằng chứng khác nhau từ Quan Lộc, Mệnh và Tài Bạch. Khi dùng Phu Thê đối cung, giữ đúng nghĩa quan hệ gần gũi và ảnh hưởng hai chiều với nghề. Cho hai dấu hiệu kiểm chứng trước khi nhận một vai trò hoặc đổi môi trường. Đừng mặc định ai cũng hợp làm quản lý.",
      targetWords: "600-900 từ",
    },
    {
      key: "money",
      title: "Chương 5: Tài chính và cách quản trị tiền bạc",
      requiredSections: ["Căn cứ từ lá số"],
      instruction: "Chỉ rõ dạng công sức nào dễ đổi thành thu nhập, chỗ nào dễ thấy thu mà chưa thấy công hoặc chi phí, và vì sao hai mặt có thể đi cùng nhau trên lá số này. Chọn một tình huống kiếm tiền và một tình huống giữ tiền khác nhau. Đưa một câu hỏi hoặc con số người đọc tự kiểm tra được trước khi chấp nhận lời mời. Không đoán thu nhập, tài sản hay khả năng sinh lời.",
      targetWords: "550-850 từ",
    },
    {
      key: "relationship",
      title: "Chương 6: Tình cảm, hôn nhân, gia đình",
      requiredSections: ["Căn cứ từ lá số"],
      instruction: "Đọc Phu Thê cùng cung đối và tam hợp để giải thích một kiểu tương tác, rồi chỉ ra hoàn cảnh nào khuynh hướng ấy giúp hai người hiểu nhau và hoàn cảnh nào dễ hiểu khác ý. Viết một cảnh có lời nói cụ thể ở cả hai phía và cách thử phân biệt khác biệt nhu cầu với cách nói chưa rõ. Không đoán tính cách của người yêu, tình trạng hôn nhân hay từng chia tay.",
      targetWords: "450-700 từ",
    },
    {
      key: "health",
      title: "Chương 7: Sức khỏe, tinh thần, nhịp sống",
      requiredSections: ["Căn cứ từ lá số"],
      instruction: "Viết về cách một ngày căng có thể kéo dài sang buổi tối, thói quen nào dễ làm bạn chậm nghỉ và dấu hiệu đời thường cho biết cần điều chỉnh. Giải thích một thay đổi nhỏ trong hoàn cảnh cụ thể. Lá số chỉ gợi ý tự quan sát sinh hoạt. Không kết luận thể chất khỏe hay yếu, suy bệnh, cơ quan hoặc tai nạn. Không đưa lời điều trị, không luận sao lưu hoặc vận năm ở chương này.",
      targetWords: "400-650 từ",
    },
    {
      key: "yearly-months",
      title: `Chương 8: Vận hạn năm ${year} và gợi ý theo từng tháng`,
      requiredSections: ["Căn cứ từ lá số"],
      instruction: `Nêu điều đã có từ lá số gốc, hoàn cảnh kéo dài của đại vận và dữ kiện chỉ thuộc năm ${year}. Giải thích sao lưu nào làm một chủ đề đáng chú ý hơn trong năm này và giới hạn kết luận. Sau đó viết đủ 12 mục từ ### Tháng 1 đến ### Tháng 12 như lịch tự đối chiếu. Gợi ý của các tháng phát triển từ 2–3 chủ đề đã luận cho chính lá số này. Mỗi mục một đoạn ngắn có một việc nên kiểm tra và một việc có thể làm, không tự an nguyệt vận hoặc hẹn tháng có biến cố.`,
      targetWords: "900-1300 từ",
    },
    {
      key: "action-plan",
      title: "Chương 9: Kế hoạch hành động cá nhân",
      requiredSections: ["30 ngày đầu", "Từ ngày 31 đến ngày 90"],
      instruction: "Rút ra một đến hai ưu tiên từ những chương trước. Viết thành đoạn về bước thử đầu tiên, điều quan sát được sau một tháng và cách quyết định tiếp tục, đổi cách hoặc dừng khi đủ ba tháng. Cho thấy hai mốc liên quan với nhau.",
      targetWords: "450-700 từ",
    },
  ];
}

function paidReadingQualityRules(isFullReport: boolean) {
  return `${readingVoiceBrief(!isFullReport)}
- Đi sâu bằng cách nối từ hai dữ kiện liên quan trở lên khi có đủ căn cứ. Nêu khi nào xu hướng biểu hiện rõ, khi nào có thể khác đi, và hệ quả trong một lựa chọn thực tế.
- Giải nghĩa thuật ngữ bằng một câu ngắn ngay khi thật sự cần dùng. Giữ phần căn cứ ngắn, mỗi dòng chỉ nêu dữ kiện đã dùng và nó giải thích ý nào.
- Mỗi chương trả lời một câu hỏi riêng. Chương 9 gom việc cần làm thành kế hoạch có thời điểm và dấu hiệu để kiểm tra.`;
}

function paidTemporalGuidance(chart: TuViChart, type: ReadingKey, scopeKey: string) {
  const viewYear = chart.input.viewYear;
  const currentAge = chartAge(chart);
  const yearFromScope =
    Number(scopeKey.match(/^tieu-(\d{4})$/)?.[1]) ||
    Number(scopeKey.match(/^(\d{4})-\d{2}(?:-\d{2})?$/)?.[1]) ||
    (type === "FULL" ? viewYear : 0);
  const range = scopeKey.match(/^(\d+)-(\d+)$/);
  const rangeEnd = range ? Number(range[2]) : null;
  const isPastYear = Boolean(yearFromScope && yearFromScope < viewYear);
  const isPastAgeRange = rangeEnd !== null && rangeEnd < currentAge;

  if (isPastYear || isPastAgeRange) {
    return `Bối cảnh thời gian: Phạm vi này nằm trong quá khứ so với năm xem ${viewYear}.
- không khuyên người đọc làm việc trong năm đã qua. Hãy đọc giai đoạn đó như nguyên nhân, vết hằn, tài sản ngầm hoặc bài học còn ảnh hưởng đến hiện tại.
- Quá khứ -> nguyên nhân hiện tại -> định hướng tương lai: bắt buộc có một đoạn giải thích vì sao người đọc cần nhìn lại giai đoạn này vào lúc này.
- Khi nói về chuyện đã qua, nêu khả năng hoặc câu hỏi để người đọc đối chiếu; không coi sự kiện chưa được xác nhận là đã xảy ra.
- Phần gợi ý nên tập trung xử lý tàn dư của giai đoạn cũ: gỡ lớp phòng thủ, khai thác kỹ năng/tài sản ngầm, hàn gắn hoặc buông bỏ triệt để các mâu thuẫn còn kéo dài.`;
  }

  return `Bối cảnh thời gian: Phạm vi này thuộc hiện tại hoặc tương lai gần so với năm xem ${viewYear}.
- Viết theo hướng dễ làm theo: người đọc nên ưu tiên gì trước, nên trì hoãn gì, dấu hiệu nào cần theo dõi lại.
- Nếu có rủi ro, hãy chuyển thành việc cụ thể: đi chậm lại, kiểm tra giấy tờ/tiền bạc/sức khỏe/quan hệ, đặt mốc xem lại.
- Nếu có điểm sáng, chỉ rõ cách biến nó thành lợi thế thực tế trong công việc, tiền bạc, quan hệ hoặc nhịp sống.`;
}

function paidReadingUpperTargetWords(chapter?: PaidReadingChapter, fallback = 900) {
  const matches = chapter?.targetWords.match(/\d[\d.]*/g);
  if (!matches?.length) return fallback;
  const values = matches.map((value) => Number(value.replace(/\./g, ""))).filter((value) => Number.isFinite(value) && value > 0);
  return values.length ? Math.max(...values) : fallback;
}

export function paidReadingMaxTokens(type: ReadingKey, chapter?: PaidReadingChapter) {
  if (type === "FULL") {
    const targetWords = paidReadingUpperTargetWords(chapter, 1200);
    return Math.min(PAID_READING_CHAPTER_MAX_TOKENS, Math.max(2600, Math.ceil(targetWords * 2.8)));
  }
  if (type === "DAI_VAN") return 3600;
  if (type === "PALACE" || type === "TIEU_VAN") return 3200;
  if (type === "NGUYET_VAN") return 2600;
  if (type === "NHAT_VAN") return 1800;

  const target = paidReadingUpperTargetWords(chapter);
  return Math.min(PAID_READING_CHAPTER_MAX_TOKENS, Math.max(2600, Math.ceil(target * 3.8)));
}

export function paidReadingChapterPrompt(
  chart: TuViChart,
  type: ReadingKey,
  scopeKey: string,
  focus: ReturnType<typeof getFocusData>,
  chapter: PaidReadingChapter,
  index: number,
  total: number,
  actionContext = "",
) {
  const summary = getDeepReadingSummary(chart);
  const sectionLines = chapter.requiredSections.map((section) => `## ${section}`).join("\n");
  const isFullReport = type === "FULL";
  const unitName = isFullReport ? "chương" : "phần luận giải";
  const startLine = isFullReport ? `# ${chapter.title}` : `# ${FEATURE_PRICES[type].label}: ${scopeKey}`;
  const temporalGuidance = paidTemporalGuidance(chart, type, scopeKey);
  const decade = isFullReport ? compactDecadeContext(chart) : null;
  const dataContext = decade
    ? `Đại vận tại năm xem: ${decade.current}${decade.currentYearIndex ? `, năm thứ ${decade.currentYearIndex} trong giai đoạn này` : ""}. Tứ Hóa trong lớp lá số gốc thuộc năm sinh, kể cả khi chúng nằm đúng cung đại vận. Chỉ chương vận năm dùng sao lưu để luận năm. Engine không cấp Tứ Hóa riêng của đại vận, Tứ Hóa lưu niên hoặc sao theo tháng cho báo cáo này.
${formatPaidChapterEvidence(chart, chapter.key, decade.currentPalace)}`
    : `Hồ sơ bằng chứng dùng chung:\n${formatChartEvidence(buildChartEvidenceProfile(chart))}\n\n${compactFocusedChartContext(chart, type, scopeKey, focus)}`;
  const actionContextBlock = chapter.key === "action-plan" && actionContext
    ? `\n\nKết luận đã chắt lọc từ tám chương trước, chỉ dùng để lập kế hoạch và không chép lại nguyên văn:\n${actionContext}`
    : "";
  const fullFormatRules = `- Ngay dưới tiêu đề chương, viết đoạn văn đi thẳng vào chuyện của bạn. Dùng phần lớn dung lượng để phát triển ý thành các đoạn văn nối nhau. Dùng tình huống cụ thể, giải thích vì sao dễ lặp lại, chi tiết nào làm kết quả khác đi và hệ quả đối với bạn. Có thể đan nhận định, dẫn chứng và cách xử lý ngay trong cùng một đoạn.
- Đặt tiêu đề phụ riêng khi đổi chủ đề thật sự. Bỏ các nhãn dùng chung như "Điều đáng chú ý", "Trong đời sống", "Tự đối chiếu". Câu hỏi và gợi ý chỉ xuất hiện ở chỗ chúng giúp người đọc hiểu tiếp câu chuyện.
${chapter.key === "action-plan"
    ? '- Dùng hai tiêu đề phụ "## 30 ngày đầu" và "## Từ ngày 31 đến ngày 90" theo thứ tự này. Chọn tối đa hai kết luận riêng của bài, nói vì sao đáng thử trước, rồi cho một dấu hiệu để đổi cách hoặc dừng. Không biến chương này thành lời nhắc chung về ngủ nghỉ, chi tiêu và làm việc.'
    : `- Chọn hai dữ kiện thật có tác động khác nhau. Giải thích dữ kiện nào ở cung đang luận, dữ kiện nào từ tam hợp hoặc đối cung làm thay đổi kết luận, và khi nào người đọc sẽ thấy khác biệt. Nếu hai dữ kiện bổ trợ nhau, giải thích chúng bổ trợ việc gì. Ví dụ đời sống phải phụ thuộc vào nhận định ấy, đừng dùng tình huống có thể bê nguyên qua một lá số khác.
- Nếu cung vô chính diệu, đọc chính tinh ở đối cung cùng tam hợp và dấu hiệu ngay tại cung; giữ nguyên vị trí của sao khi viết. Không diễn giải thiếu chính tinh thành thiếu khả năng. Sao có trạng thái Hãm cần luận cách phát huy có điều kiện hoặc cái giá phải trả; không gọi là sao ở thế mạnh. Cung đối hoặc tam hợp vẫn giữ chủ đề đời sống của chính cung đó.
- Cuối chương đặt mục "## Căn cứ từ lá số" đúng một lần. Viết 2–4 dòng, mỗi dòng theo mẫu "- Cung [tên], lá số gốc: [tên sao thật] — [giải thích ý đã dùng]". Giữ nguyên tên và vị trí, ví dụ nếu dữ liệu ghi Hóa Lộc (Tham Lang) thì chép trọn tên đó. Dùng ít nhất hai cung, gồm cung đang luận. Riêng chương vận năm phải có cả dữ kiện gốc và một dòng lưu niên dạng "- Cung [tên], lưu niên: [tên sao lưu thật] — [ý đã dùng]". Phần văn chính phải tự dễ hiểu khi chưa mở mục này.`}`;
  const formatRules = isFullReport
    ? fullFormatRules
    : `- Ở phần dữ kiện: chỉ ghi 3-5 bằng chứng tử vi mạnh nhất, có thể nêu trạng thái sao (M/V/Đ/B/H), nhưng không liệt kê giàn giáo dữ liệu dài. Mỗi bằng chứng phải có một câu diễn giải đời sống đi kèm.
- Ở phần luận giải: giải thích sâu bằng các tình huống cụ thể, nhưng mỗi đoạn tối đa 3-4 dòng khi đọc trên điện thoại.
- Ở phần lưu ý: mọi sao hãm, sát tinh, lưu sát tinh phải chuyển thành lời khuyên đi chậm, kiểm tra kỹ và giữ an toàn; không dọa, không kết luận tuyệt đối.
- Ở phần gợi ý: dùng ít nhất 3 bullet hành động rõ việc nên làm, nên tránh, nhịp kiểm tra lại.
- Nếu là vận năm hoặc nguyệt/nhật vận, hãy nêu trọng tâm thời gian đang mở khóa thật cụ thể.`;

  return `Bạn là chuyên gia tử vi Việt Nam. Hãy viết ${unitName} ${isFullReport ? `${chapter.title} (${index + 1}/${total})` : "đang mở khóa"} cho báo cáo trả phí.

Loại luận: ${FEATURE_PRICES[type].label}
Phạm vi: ${scopeKey}
Người xem: ${chart.input.fullName}
Giới tính: ${chart.input.gender === "female" ? "Nữ" : "Nam"}
Tuổi theo năm xem: ${summary.age}
Xưng hô ưu tiên trong bài: ${isFullReport ? "bạn" : summary.viewerAddress}
Năm xem: ${chart.input.viewYear}
Mục tiêu toàn bộ bản FULL/all: ${PAID_FULL_WORD_TARGET}; riêng chương này: ${chapter.targetWords}
Chiến lược prompt: ${PAID_READING_VERSION}
${isFullReport ? "" : `Trọng tâm dữ liệu: ${focus.title}\n\nDữ liệu nổi bật:\n- ${focus.evidence.join("\n- ")}\n`}

${paidReadingQualityRules(isFullReport)}

${temporalGuidance}

${dataContext}${actionContextBlock}

Yêu cầu bắt buộc:
- Chỉ viết ${unitName} này, không viết lan sang phạm vi khác.
- Viết như hồ sơ tư vấn riêng cho ${chart.input.fullName}; không viết như bài blog kiến thức chung.
- Mỗi kết luận quan trọng phải nối với ít nhất một bằng chứng cung, sao, trạng thái sao, Tuần/Triệt hoặc đại vận đã cấp.
- Phân tích rõ điểm mạnh, điểm yếu cần quản trị, cơ hội tài chính/đời sống và thời điểm rủi ro khi phù hợp với chương.
- Không tự tính lại lá số, không đổi ngày giờ, không tự thêm sao ngoài dữ liệu đã cấp.
- Không lặp lại lời chào ở đầu chương: chỉ Chương 1 được chào rất ngắn nếu thật cần, các chương 2-9 đi thẳng vào vấn đề.
- Dùng đúng các mục được yêu cầu. Không đưa bảng kỹ thuật vào phần văn chính.
- không lặp lại cùng một nhận định giữa các chương. Nếu cùng một sao/cung đã được nhắc, hãy dùng nó để rút ra một quyết định, hành động hoặc cảnh báo khác.
- Tuyệt đối không được in lại nhãn nội bộ hoặc câu lệnh prompt như "Loại luận", "Phạm vi", "Chiến lược prompt", "Trọng tâm dữ liệu", "Trọng tâm nội dung", "Dữ liệu nổi bật", "Dữ liệu 12 cung", "Dữ liệu lá số JSON"; chỉ xuất bản văn hoàn chỉnh cho khách hàng.
- Nội dung phải tạo cảm giác an tâm, rõ ràng, đáng tiền cho người đọc 30-60 tuổi.
- Ưu tiên người lớn tuổi: câu ngắn, từ quen thuộc, mỗi đoạn 2-4 câu; đọc xong hiểu ngay mình nên chú ý điều gì.
- mỗi thuật ngữ tử vi phải được giải thích ngay bằng lời đời thường trong cùng câu hoặc câu kế tiếp.
- tránh từ chuyên môn khi không cần; nếu dùng được lời giản dị thì dùng lời giản dị.
- Tinh gọn: giữ ý chính, bỏ đoạn dẫn dài, không kéo dài chỉ để đủ chữ.
- BẮT BUỘC độ dài riêng phần này: ${chapter.targetWords}; không trả lời ngắn hơn mốc dưới của phạm vi này.
- Xưng hô tự nhiên: dùng "${isFullReport ? "bạn" : summary.viewerAddress}" khi cần gọi trực tiếp người xem.
- Bắt đầu bằng đúng dòng Markdown: ${startLine}
${isFullReport ? "" : `- Phải có đúng các heading dưới đây, đúng thứ tự:\n${sectionLines}\n`}${formatRules}
- Không dùng từ ngữ quá kỹ thuật hoặc quá mê tín. Viết như một chuyên gia đang tư vấn bình tĩnh cho người trưởng thành.

Trọng tâm nội dung:
${chapter.instruction}`;
}

function fallbackChapterBody(chart: TuViChart, chapter: PaidReadingChapter, focus?: ReturnType<typeof getFocusData>) {
  const summary = getDeepReadingSummary(chart);
  const focusPalaces = compactImportantPalaces(chart).split("\n").slice(0, 4).join("\n- ");
  const focusEvidence = focus ? focus.evidence.join("\n- ") : focusPalaces;
  if (chapter.key === "focused-reading") {
    return `# ${focus?.title || chapter.title}

## Tóm tắt dễ hiểu
Phần này đọc riêng ${focus?.title || "phạm vi đang mở khóa"} cho ${summary.viewerAddress} ${chart.input.fullName}. Nội dung chỉ dùng dữ liệu lá số đã tính sẵn, tập trung vào ý nghĩa thực tế, điểm nên phát huy và điều cần quản trị trong đời sống.

## Dữ kiện tử vi đã dùng
- Mệnh: ${chart.menh}; Thân: ${chart.than}; Cục: ${chart.cuc}; năm xem ${chart.input.viewYear}.
- Trọng tâm mở khóa: ${focus?.title || chapter.title}.
- Dữ kiện nổi bật:
- ${focusEvidence}

## Luận giải theo đời sống
Các tín hiệu tử vi trong phần này nên được hiểu như bản định hướng. Điểm thuận lợi giúp ${summary.viewerAddress} biết vùng nào có thể chủ động phát huy; điểm khó là lời nhắc để đi chậm, kiểm tra kỹ và có kế hoạch dự phòng.

Với phạm vi đang mở, nên ưu tiên cách làm rõ ràng, tránh quyết định theo cảm xúc nhất thời. Nếu có sao hãm, sát tinh hoặc sao lưu gây áp lực, ý nghĩa chính là quản trị rủi ro chứ không phải một kết luận chắc chắn.

Nếu đây là cung, hãy đọc cung đó như một vùng đời sống cần quản trị: đâu là điểm sáng có thể dùng, đâu là điểm dễ quá tay, và khi nào nên hỏi thêm người có chuyên môn. Nếu đây là vận hạn theo năm, tháng hoặc ngày, hãy đặt nó vào nền đại vận và bối cảnh năm xem để người đọc không hiểu rời rạc. Mục tiêu là giúp ${summary.viewerAddress} biết nên ưu tiên điều gì trước, điều gì nên trì hoãn và dấu hiệu nào cần theo dõi lại.

Một phần luận giải có giá trị không nên chỉ nói tốt xấu. Nó cần chỉ ra vì sao lá số gợi ý như vậy, liên hệ với công việc, tài chính, quan hệ, sức khỏe tinh thần và nhịp sống. Khi tín hiệu thuận mạnh, lời khuyên vẫn cần điều kiện đi kèm; khi tín hiệu căng, lời khuyên phải chuyển thành kế hoạch giảm rủi ro, không tạo cảm giác sợ hãi.

## Điều cần lưu ý
- Không nên dùng phần luận này để thay thế quyết định chuyên môn về tài chính, pháp lý hoặc y tế.
- Khi có nhiều tín hiệu căng, hãy giảm tốc độ, kiểm tra giấy tờ, tiền bạc và các cam kết quan trọng.
- Giữ nhịp sinh hoạt ổn định sẽ giúp giảm tác động của các giai đoạn dễ dao động.

## Gợi ý nên làm
- Chọn 1 việc quan trọng nhất trong 7-30 ngày tới và làm từng bước có kiểm tra.
- Tránh hứa quá nhiều hoặc mở rộng việc mới khi nguồn lực chưa rõ.
- Ghi lại các quyết định lớn để sau này đối chiếu lại với thực tế.
- Nếu đang cân nhắc việc lớn, hãy chia thành 2-3 bước nhỏ, mỗi bước có tiêu chí dừng rõ ràng.
- Khi thấy áp lực tăng, ưu tiên ngủ nghỉ, sức khỏe, giấy tờ và dòng tiền trước khi nhận thêm cam kết.`;
  }
  if (chapter.key === "action-plan") {
    const sections = buildFreeReadingSections(chart);
    const work = sections.find(({ key }) => key === "quan_loc");
    const money = sections.find(({ key }) => key === "tai_bach");
    return `# ${chapter.title}

Chọn một việc đã tốn nhiều thời gian hơn dự tính trong tháng vừa rồi. Hãy nhớ lại chỗ việc bắt đầu chậm, ai có thể quyết được lúc đó và điều gì đến giờ vẫn phải hỏi lại. Từ một trường hợp ấy, bạn sẽ dễ chọn một thay đổi nhỏ để thử.

## 30 ngày đầu

${work?.practicalTip || "Chốt bằng văn bản việc bạn chịu trách nhiệm và quyền bạn có để hoàn thành."} Sau lần thực hiện đầu tiên, xem bạn có phải làm lại phần nào hay chờ thêm câu trả lời. Nếu có, hỏi người liên quan về đúng bước đang vướng trước khi đổi cả cách làm.

${money?.practicalTip || "Ghi lại khoản đã hứa chi và kiểm tra số dư sau các khoản bắt buộc."} Cuối tháng, nhìn lại một khoản phát sinh hoặc một việc đã bớt công. Ghi ra điều gì trong cách làm mới đã tạo được khác biệt.

## Từ ngày 31 đến ngày 90

Thử giữ cách làm có kết quả thêm vài lượt. Nếu người khác vẫn chờ bạn chốt, hẹn một cuộc trao đổi riêng về quyền quyết định hoặc phần việc cần bàn giao. Hãy để người trực tiếp làm thử một lượt rồi quay lại nói về chỗ họ còn thiếu thông tin.

Đến cuối tháng thứ ba, so lại thời gian và chi phí thực tế với lúc bắt đầu. Khi khác biệt đã đủ rõ, bạn có thể quyết định có dùng cách này cho việc khác hay giữ ở phạm vi thử ban đầu.`;
  }
  const yearOnly = chapter.key === "yearly-months";
  const palaceNames = chapter.key === "twelve-palaces"
    ? chart.palaces.map((palace) => palace.name)
    : PAID_PALACE_GROUPS[chapter.key] || [];
  const notes = palaceNames.map((name) => paidPalaceNotes(chart, name, yearOnly)).filter((note) => note !== null);
  const freeSections = buildFreeReadingSections(chart);
  const freeKey = chapter.key === "career" ? "quan_loc" : chapter.key === "money" ? "tai_bach" : "menh";
  const core = freeSections.find(({ key }) => key === freeKey);
  const lead = yearOnly
    ? freeSections.find(({ key }) => key === "van_han")?.quickTake
    : chapter.key === "twelve-palaces"
      ? "Mười hai cung cho bạn nhìn lại từng mặt của cuộc sống, từ cách tự quyết đến cách chia việc với người thân và đồng nghiệp."
      : ["overview", "menh-than", "career", "money"].includes(chapter.key)
        ? core?.quickTake
        : notes.find((note) => note.rule)?.rule?.summary;
  const interpretation = notes
    .filter((note, index) => notes.findIndex(({ palace }) => palace === note.palace) === index)
    .map(({ rule, evidence }, index) => {
      if (!rule) return chapter.key === "twelve-palaces" ? evidence : "";
      if (chapter.key === "twelve-palaces") return rule.summary;
      const opening = index === 0 && chapter.key !== "overview" ? rule.strengthText : rule.summary;
      return [opening, rule.cautionText, index > 0 ? rule.lifeAdviceText : ""].filter(Boolean).join(" ");
    }).filter(Boolean).join("\n\n");
  const body = yearOnly
    ? `${interpretation}

Gợi ý 12 tháng để bạn xem lại kế hoạch. Bạn có thể đổi thứ tự theo việc đang cần xử lý.

${MONTH_READING_THEMES.map((theme, index) => `### Tháng ${index + 1}: ${theme}

${MONTH_READING_SLOWDOWNS[index].replace(/^./u, (first) => first.toUpperCase())}. Bạn có thể ${MONTH_READING_LEVERAGES[index]}.`).join("\n\n")}`
    : interpretation;
  const firstRule = notes.find((note) => note.rule)?.rule;
  const nextStep = yearOnly || chapter.key === "twelve-palaces" ? "" : firstRule?.lifeAdviceText || core?.practicalTip;
  const healthNote = chapter.key === "health"
    ? "Dùng phần này để nhìn lại thói quen sinh hoạt và áp lực. Nếu có triệu chứng kéo dài, hãy trao đổi với người có chuyên môn y tế."
    : "";
  const narrative = Array.from(new Set([lead, body, nextStep, healthNote].filter(Boolean))).join("\n\n")
    || "Bạn có thể xem các dữ kiện dưới đây cùng những cung liên quan trong bản luận giải.";

  return `# ${chapter.title}

${narrative}

## Căn cứ từ lá số
${yearOnly ? `- Đại vận tại năm ${chart.input.viewYear}: ${compactDecadeContext(chart).current}. Đây là bối cảnh nhiều năm.\n` : ""}${chapter.key === "menh-than" ? `- Thân cư tại cung ${palaceByName(chart, "Thân")?.name || "chưa xác định"}.\n` : ""}${Array.from(new Set(notes.map(({ evidence }) => `- ${evidence}`))).join("\n")}`;
}

async function generatePaidChapter(prompt: string, maxTokens: number) {
  const routed = await generateWithLlmRouter({
    prompt,
    maxTokens,
    temperature: 0.48,
    providerOrder: [...READING_PROVIDER_ORDER],
    groqModel: READING_GROQ_MODEL,
  });
  if (routed) return { content: routed.text, model: routed.model };
  return null;
}

export function refreshLegacyPaidReading(chart: TuViChart, content: string) {
  const chapters = paidReadingChapters(chart, "FULL");
  return content.replace(/^# ([^\r\n]+)\r?\n[\s\S]*?(?=^# |(?![\s\S]))/gmu, (block, title: string) => {
    const chapter = chapters.find((item) => item.title === title.trim());
    const oldFallback = block.includes("Chương này nên được đọc như một bản định hướng nhanh trước khi đi vào chi tiết:")
      || (chapter?.key === "action-plan" && block.includes("Chọn một ưu tiên có tác động lớn nhất")
        && block.includes("Thiết lập một mục tiêu chính, chia thành bốn mốc tuần"));
    if (!chapter || !oldFallback) return block;
    // Older eight-chapter reports collect these sections into the original action-plan anchor.
    const legacyGuide = block.match(/^## Cẩm nang hành động[ \t]*\r?\n[\s\S]*?(?=^## |(?![\s\S]))/mu)?.[0].trim();
    return [fallbackChapterBody(chart, chapter), legacyGuide, ""].filter((part) => part !== undefined).join("\n\n");
  });
}
