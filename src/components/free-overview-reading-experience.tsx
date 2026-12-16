import { ArrowRight, ArrowUp, BriefcaseBusiness, CalendarDays, ChevronRight, CircleUserRound, Coins, HeartHandshake, House } from "lucide-react";
import Image from "next/image";
import type { buildPaidReadingPreview, freeLifeTopics } from "@/lib/free-overview-engine";
import { formatVnd } from "@/lib/format";
import { FULL_READING_PACKAGES } from "@/lib/full-reading-packages";
import { MarkdownContent } from "@/components/markdown-content";
import { premiumReadingModalId } from "@/components/premium-reading-target";
import { ReadingOfferFeedback } from "@/components/reading-offer-feedback";
import { ASSISTANT_STARTER_QUESTIONS } from "@/lib/reading-offer";

type FreeOverviewSection = {
  number: 1 | 2 | 3 | 4;
  navTitle: string;
  id: string;
  body: string;
  evidence: string;
  selfCheck: string;
  premiumPreview: string;
  tone: "identity" | "finance" | "career" | "timing";
};

const SECTION_META = {
  1: { navTitle: "Bản thân", tone: "identity", icon: CircleUserRound },
  2: { navTitle: "Tiền bạc", tone: "finance", icon: Coins },
  3: { navTitle: "Sự nghiệp và công danh", tone: "career", icon: BriefcaseBusiness },
  4: { navTitle: "Vận năm", tone: "timing", icon: CalendarDays },
} as const;

const CHAPTER_QUESTIONS = {
  1: "Khi chịu áp lực, bạn thường tự quyết hay nhận lời vì ngại làm người khác thất vọng?",
  2: "Khoản thu nào đáng để bạn dành thêm thời gian, khoản nào dễ khiến bạn làm nhiều mà giữ lại ít?",
  3: "Bạn hợp tự quyết công việc hay có người cùng bàn bạc? Khi đổi vai trò, bạn nên hỏi rõ điều gì?",
  4: "Trong 12 tháng của năm bạn chọn, khi nào nên tập trung vào việc đang làm, khi nào có thể thử hướng mới?",
};

const LIFE_ICONS = {
  "tinh-duyen": HeartHandshake,
  "gia-dinh": House,
  "cong-viec": BriefcaseBusiness,
};

function cleanMarkdownText(content: string) {
  return content
    .replace(/\[([^\]]+)\]\([^)]+\)/gu, "$1")
    .replace(/[*_~`>#]/gu, "")
    .replace(/^\s*[-+]\s+/gmu, "")
    .replace(/\s+/gu, " ")
    .trim();
}

export function parseFreeOverviewSections(content: string): FreeOverviewSection[] {
  const matches = Array.from(content.matchAll(/^##\s+([1-4])\.\s+(.+)$/gmu));

  return matches.map((match, index) => {
    const number = Number(match[1]) as keyof typeof SECTION_META;
    const title = match[2].trim();
    const start = (match.index || 0) + match[0].length;
    const end = matches[index + 1]?.index ?? content.length;
    let sectionContent = content.slice(start, end).trim();
    const trailingSalesHeading = sectionContent.search(/^##\s+/mu);
    if (trailingSalesHeading >= 0) sectionContent = sectionContent.slice(0, trailingSalesHeading).trim();

    const premiumMarker = sectionContent.search(/^🔒\s*Nâng cấp Premium để xem:\s*$/mu);
    const body = (premiumMarker >= 0 ? sectionContent.slice(0, premiumMarker) : sectionContent)
      .replace(/^\[Block Nội dung - .+\]:\s*$/gmu, "")
      .replace(/^(?:[-+]\s+|\*\*(?:Lợi thế nổi bật|Điểm nổi bật|Điểm dễ vướng|Đọc nhanh):\*\*\s*)/gmu, "")
      .trim();
    const premiumPreview = (premiumMarker >= 0
      ? sectionContent.slice(premiumMarker).replace(/^🔒\s*Nâng cấp Premium để xem:\s*/u, "")
      : ""
    ).trim();
    const meta = SECTION_META[number];

    const notes = splitReadingNotes(body);
    return {
      number,
      navTitle: number === 4 ? title.match(/\b20\d{2}\b/u)?.[0] ? `Vận ${title.match(/\b20\d{2}\b/u)?.[0]}` : meta.navTitle : meta.navTitle,
      id: `free-insight-${number}`,
      ...notes,
      premiumPreview,
      tone: meta.tone,
    };
  });
}

function overviewExcerpt(content: string) {
  const paragraph = cleanMarkdownText(content.split(/\n\s*\n/u)[0] ?? "");
  const sentence = paragraph.split(/(?<=[.!?])\s+/u)[0] ?? "";
  if (sentence.length <= 150) return sentence;
  return `${sentence.slice(0, 150).replace(/\s+\S*$/u, "")}…`;
}

function splitReadingNotes(body: string) {
  const paragraphs = body.split(/\n{2,}/u).map((part) => part.trim()).filter(Boolean);
  const selfCheckIndex = paragraphs.findIndex((part) => /^(Để tự đối chiếu|Tự kiểm tra|Bạn có thể tự kiểm tra)/iu.test(cleanMarkdownText(part)));
  const evidenceIndex = paragraphs.findIndex((part) => /^Căn cứ (từ lá số:|trực tiếp)/iu.test(cleanMarkdownText(part)));
  return {
    body: paragraphs.filter((_, index) => index !== selfCheckIndex && index !== evidenceIndex).join("\n\n"),
    selfCheck: selfCheckIndex < 0 ? "" : paragraphs[selfCheckIndex],
    evidence: evidenceIndex < 0 ? "" : paragraphs[evidenceIndex].replace(/^Căn cứ từ lá số:\s*/iu, ""),
  };
}

export function FreeOverviewReadingExperience({
  content,
  fullName,
  chartId,
  canCheckoutFull,
  remaining = 0,
  lifeTopics = [],
  paidPreview,
}: {
  content: string;
  fullName: string;
  chartId: string;
  canCheckoutFull: boolean;
  remaining?: number;
  lifeTopics?: ReturnType<typeof freeLifeTopics>;
  paidPreview?: ReturnType<typeof buildPaidReadingPreview>;
}) {
  const sections = parseFreeOverviewSections(content);
  const price = formatVnd(FULL_READING_PACKAGES[0].amountVnd);
  function topicOffer(question: string) {
    if (!canCheckoutFull) return null;
    return (
      <div className="free-reading-preview">
        <strong>Trong bản luận giải 9 chương</strong>
        <p>{question}</p>
        <button type="button" className="free-reading-topic-cta"
          popoverTarget={premiumReadingModalId(chartId)}
          data-ad-click={remaining === 0 ? "full_offer_context_clicked" : undefined}
          data-chart-id={chartId} data-cta-location="free_overview_topic">
          {remaining > 0 ? "Dùng lượt đã mua" : `Xem gói · ${price}`} <ArrowRight size={17} aria-hidden="true" />
        </button>
      </div>
    );
  }
  const finalOffer = canCheckoutFull && (
    <section id="doc-thu-ban-chuyen-sau" className="free-overview-final-offer" aria-labelledby="free-overview-final-title"
      data-ad-view={remaining === 0 ? "full_offer_bottom_viewed" : undefined} data-chart-id={chartId}>
      <h2 id="free-overview-final-title">
        {paidPreview ? "Đọc thử bản luận giải chuyên sâu" : "Bản chuyên sâu giúp bạn xem thêm điều gì?"}
      </h2>
      {paidPreview && (
        <div className="free-overview-sample">
          <h3>{paidPreview.title}</h3>
          <p>{paidPreview.finding}</p>
          {paidPreview.moneyExample && (
            <details className="free-overview-sample-evidence">
              <summary>Đọc thêm về tiền bạc</summary>
              <p>{paidPreview.moneyExample}</p>
            </details>
          )}
          <details className="free-overview-sample-evidence">
            <summary>Căn cứ từ lá số</summary>
            <p>{paidPreview.evidence}</p>
          </details>
        </div>
      )}
      <ul className="free-overview-offer-benefits">
        <li><strong>9 chương</strong> đối chiếu 12 cung về công việc, tiền bạc và tình cảm.</li>
        <li>Vận từng tháng và kế hoạch 90 ngày.</li>
      </ul>
      <details className="free-overview-sample-evidence">
        <summary>3 câu hỏi với Cố vấn AI</summary>
        <p>Khi có bài luận, bạn có thể tự đặt câu hỏi về lá số hoặc chọn một trong các câu gợi ý dưới đây.</p>
        <ul className="free-overview-offer-benefits">
          {ASSISTANT_STARTER_QUESTIONS.map(question => <li key={question}>{question}</li>)}
        </ul>
      </details>
      <button type="button" className="btn btn-primary btn-large free-overview-final-cta"
        popoverTarget={premiumReadingModalId(chartId)} data-ad-click={remaining === 0 ? "full_offer_bottom_clicked" : undefined}
        data-chart-id={chartId} data-cta-location="free_overview_sample">
        {remaining > 0 ? "Dùng lượt đã mua" : `Mở 9 chương · ${price}`} <ArrowRight size={18} aria-hidden="true" />
      </button>
      <p className="free-overview-offer-note">{remaining > 0 ? "Dùng 1 lượt để mở bản chuyên sâu cho lá số này." : "Giá cho 1 lá số. Trả một lần, đọc lại miễn phí. Mua và xem không cần đăng nhập."}</p>
      {remaining === 0 && <ReadingOfferFeedback />}
    </section>
  );

  if (!sections.length) {
    return <div className="free-overview-reading-experience"><MarkdownContent content={content} />{finalOffer}</div>;
  }

  const additionalTopics = lifeTopics.filter(topic => topic.id !== "cong-viec" || !sections.some(section => section.number === 3));
  const topics = [
    ...sections.map(section => ({
      id: section.id,
      title: section.navTitle,
      excerpt: overviewExcerpt(section.body),
      icon: SECTION_META[section.number].icon,
    })),
    ...additionalTopics.map(topic => ({
      id: `luan-${topic.id}`,
      title: topic.title,
      excerpt: overviewExcerpt(topic.body),
      icon: LIFE_ICONS[topic.id],
    })),
  ];

  return (
    <div className="free-overview-reading-experience">
      <header className="free-reading-cover">
        <Image src="/free-reading-cover.webp" alt="" fill sizes="(max-width: 1152px) 100vw, 1080px" />
        <h2>Luận giải của {fullName}</h2>
        <a href="#chu-de-luan-giai">Xem tóm tắt theo chủ đề <ArrowRight size={17} aria-hidden="true" /></a>
      </header>
      <section className="free-reading-index" id="chu-de-luan-giai" aria-labelledby="free-overview-quick-title">
        <h2 id="free-overview-quick-title">Tóm tắt theo chủ đề</h2>
        <nav aria-label="Điều hướng luận giải miễn phí">
          <table className="free-reading-topics" aria-labelledby="free-overview-quick-title">
            <thead><tr><th scope="col">Chủ đề</th><th scope="col">Điểm đáng chú ý</th></tr></thead>
            <tbody>
              {topics.map(({ id, title, excerpt, icon: Icon }) => (
                <tr key={id}>
                  <th scope="row">
                    <a href={`#${id}`}>
                      <span className="free-reading-icon"><Icon size={19} aria-hidden="true" /></span>
                      <span>{title}</span><ChevronRight className="free-reading-topic-arrow" size={16} aria-hidden="true" />
                    </a>
                  </th>
                  <td>{excerpt || "Chưa đủ căn cứ để luận cụ thể."}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </nav>
        <a className="chart-reading-jump" href="#chart-palaces">Về bàn lá số</a>
      </section>
      {finalOffer}

      {sections.map(section => {
        const Icon = SECTION_META[section.number].icon;
        return (
          <section key={section.id} id={section.id} className="free-reading-topic"
            data-ad-view="free_overview_section_viewed" data-reading-section={section.number} data-offer-context={section.tone}>
            <h3><span className="free-reading-icon"><Icon size={22} aria-hidden="true" /></span>{section.navTitle}</h3>
            <MarkdownContent content={section.body} />
            {section.selfCheck && <details className="free-overview-evidence">
              <summary>Tự đối chiếu với thực tế</summary>
              <p>{cleanMarkdownText(section.selfCheck).replace(/^(Để tự đối chiếu|Tự kiểm tra)[:,]?\s*/iu, "").replace(/^./u, letter => letter.toLocaleUpperCase("vi"))}</p>
            </details>}
            {section.evidence && <details className="free-overview-evidence">
              <summary>Căn cứ từ lá số</summary>
              <MarkdownContent content={section.evidence} />
            </details>}
            {topicOffer(CHAPTER_QUESTIONS[section.number])}
            <a className="chart-reading-jump" href="#chu-de-luan-giai"><ArrowUp size={16} aria-hidden="true" /> Về danh sách chủ đề</a>
          </section>
        );
      })}
      {additionalTopics.map(topic => {
        const Icon = LIFE_ICONS[topic.id];
        return (
          <section key={topic.palace} id={`luan-${topic.id}`} className="free-reading-topic">
            <h3><span className="free-reading-icon"><Icon size={22} aria-hidden="true" /></span>{topic.title}</h3>
            {topic.body && <p>{topic.body}</p>}
            {topic.interpretation.map(paragraph => <p key={paragraph}>{paragraph}</p>)}
            {!topic.body && <p>Lá số của bạn chưa đủ căn cứ để luận cụ thể ở phần này.</p>}
            {topic.evidence && <details className="free-overview-evidence">
              <summary>Căn cứ từ lá số</summary>
              <p>{topic.evidence}</p>
            </details>}
            {topicOffer(topic.deeper)}
            <a className="chart-reading-jump" href="#chu-de-luan-giai"><ArrowUp size={16} aria-hidden="true" /> Về danh sách chủ đề</a>
          </section>
        );
      })}
    </div>
  );
}
