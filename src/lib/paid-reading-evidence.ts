import type { Palace, StarBrightness, TuViChart } from "@/lib/chart";

const CHAPTER_PALACES: Record<string, string> = {
  overview: "Mệnh",
  "menh-than": "Mệnh",
  "twelve-palaces": "Mệnh",
  career: "Quan Lộc",
  money: "Tài Bạch",
  relationship: "Phu Thê",
  health: "Tật Ách",
  "yearly-months": "Mệnh",
};

const STRUCTURAL_STARS = /^(?:Hóa |Tuần$|Triệt$|Lộc Tồn$|Kình Dương$|Đà La$|Địa Không$|Địa Kiếp$|Tả Phù$|Hữu Bật$|Thiên Khôi$|Thiên Việt$|Văn Xương$|Văn Khúc$|Thiên Mã$|Hỏa Tinh$|Linh Tinh$)/u;
const BRIGHTNESS: Record<StarBrightness, string> = { M: "Miếu", V: "Vượng", Đ: "Đắc", B: "Bình", H: "Hãm" };

// Reading relationships only. Positions and both star layers come from the existing chart.
// Method reference: https://github.com/FANzR-arch/Numerologist_skills/blob/main/ziwei-doushu/SKILL.md
export function formatPaidChapterEvidence(chart: TuViChart, chapterKey: string, decadePalace?: string) {
  const anchor = CHAPTER_PALACES[chapterKey];
  if (!anchor) return "";

  const byIndex = new Map(chart.palaces.map((palace) => [palace.index, palace]));
  const anchors = new Set([anchor]);
  if (chapterKey === "twelve-palaces") ["Phu Thê", "Tật Ách", "Tử Tức"].forEach((name) => anchors.add(name));
  const than = chart.palaces.find((palace) => palace.isThan);
  if (than && (chapterKey === "overview" || chapterKey === "menh-than")) anchors.add(than.name);
  if (chapterKey === "yearly-months" && decadePalace) anchors.add(decadePalace);

  const selected = new Set<Palace>();
  const connections = [];
  for (const name of anchors) {
    const palace = chart.palaces.find((item) => item.name === name);
    if (!palace) continue;
    selected.add(palace);
    const trines = [4, 8].map((offset) => byIndex.get((palace.index + offset) % 12)).filter((item) => item !== undefined);
    const opposite = byIndex.get((palace.index + 6) % 12);
    trines.forEach((item) => selected.add(item));
    if (opposite) selected.add(opposite);
    connections.push(`- ${name}: tam hợp ${trines.map((item) => item.name).join(", ") || "chưa đủ dữ liệu"}; đối cung ${opposite?.name ?? "chưa đủ dữ liệu"}`);
  }

  const palaces = chapterKey === "twelve-palaces" || chapterKey === "yearly-months" ? chart.palaces : [...selected];
  const lines = palaces.map((palace) => {
    const natal = [...palace.mainStars, ...palace.supportStars.filter((star) => STRUCTURAL_STARS.test(star))];
    const stars = natal.map((star) => {
      const state = palace.starStates?.[star];
      return state ? `${star} (${BRIGHTNESS[state]})` : star;
    });
    const year = chapterKey === "yearly-months" && palace.yearlyStars.length ? ` | lưu niên ${chart.input.viewYear}: ${palace.yearlyStars.join(", ")}` : "";
    return `- Cung ${palace.name} tại ${palace.branch}${palace.isThan ? " (Thân cư)" : ""} | lá số gốc: ${stars.join(", ")}${year}`;
  });

  return [
    "Các cung cần đọc cùng nhau:",
    ...connections,
    "Dữ kiện được phép dùng, theo từng lớp thời gian:",
    ...lines,
  ].join("\n");
}

export function hasGroundedPaidChapterEvidence(content: string, chart: TuViChart, chapterKey: string) {
  const evidence = content.split(/^## Căn cứ từ lá số[ \t]*\r?$/mu, 2)[1]?.trim();
  if (!evidence) return false;

  const palaces = new Set<string>();
  const layers = new Set<string>();
  const lines = evidence.split(/\r?\n/u).filter((line) => line.trim());
  for (const line of lines) {
    const citation = line.replaceAll("**", "").match(/^[-*] Cung (.+?), (lá số gốc|lưu niên):\s*(.+?)\s+[–—-]\s+\S/u);
    if (!citation) return false;
    const [, palaceLabel, layer, citedSigns] = citation;
    const label = palaceLabel.replace(/ \(Thân cư\)$/u, "");
    const palace = chart.palaces.find((item) => label === item.name || label === `${item.name} tại ${item.branch}`);
    if (!palace || (label !== palaceLabel && !palace.isThan)) return false;
    const isYear = layer === "lưu niên";
    if (isYear && chapterKey !== "yearly-months") return false;
    const signs = isYear ? palace.yearlyStars : [...palace.mainStars, ...palace.supportStars];
    const hasUnknownSign = citedSigns.split(/,\s*/u).some((star) => !signs.some((known) => {
      const state = palace.starStates?.[known];
      return star === known || Boolean(state && [state, BRIGHTNESS[state], `${BRIGHTNESS[state]} địa`]
        .some((brightness) => star === `${known} (${brightness})`));
    }));
    if (hasUnknownSign) return false;
    palaces.add(palace.name);
    layers.add(layer);
  }

  if (chapterKey === "yearly-months" && chart.palaces.some((palace) => palace.yearlyStars.length)) return layers.size === 2;
  return palaces.size >= 2 && (!CHAPTER_PALACES[chapterKey] || palaces.has(CHAPTER_PALACES[chapterKey]));
}
