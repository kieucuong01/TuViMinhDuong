import Link from "next/link";
import { CheckCircle2, LockKeyhole } from "lucide-react";
import { premiumReadingModalId } from "@/components/premium-reading-target";
import { formatVnd } from "@/lib/format";
import { FULL_READING_PACKAGES } from "@/lib/full-reading-packages";
import type { ReportOutlineItem } from "@/lib/chart-evidence";

function renderOutlineItems(items: ReportOutlineItem[], offset: number, unlocked: boolean) {
  return items.map((item, index) => (
    <li className="report-outline-item" key={item.key}>
      <span className="report-outline-number">{String(index + offset + 1).padStart(2, "0")}</span>
      <div>
        <h3>{item.title}</h3>
        <p>{item.description}</p>
      </div>
      {unlocked ? (
        <CheckCircle2 className="report-outline-state is-open" size={20} aria-label="Đã mở" />
      ) : (
        <LockKeyhole className="report-outline-state" size={18} aria-label="Đang khóa" />
      )}
    </li>
  ));
}

export function PersonalizedReportOutline({
  chartId,
  items,
  unlocked,
  remaining = 0,
  canReadFullOverview,
  canCheckoutFull,
}: {
  chartId: string;
  items: ReportOutlineItem[];
  unlocked: boolean;
  remaining?: number;
  canReadFullOverview: boolean;
  canCheckoutFull: boolean;
}) {
  const previewItems = items.slice(0, 3);
  const remainingItems = items.slice(3);

  return (
    <section
      id="personal-report-outline"
      className={`personal-report-outline ${unlocked ? "is-unlocked" : "is-locked"}`}
      aria-labelledby="personal-report-outline-title"
      data-chart-id={chartId}
      {...(!unlocked && canCheckoutFull && remaining === 0 ? { "data-ad-view": "full_offer_viewed" } : {})}
    >
      <div className="personal-report-outline-heading">
        {unlocked ? <p className="eyebrow">Bản chuyên sâu đã mở</p> : null}
        <h2 id="personal-report-outline-title">{items.length} chương trong bản chuyên sâu</h2>
      </div>

      <ol className="personal-report-outline-list">{renderOutlineItems(previewItems, 0, unlocked)}</ol>
      {remainingItems.length ? (
        <details className="personal-report-outline-details" open={unlocked}>
          <summary>Xem {remainingItems.length} chương còn lại</summary>
          <ol className="personal-report-outline-list" start={4}>
            {renderOutlineItems(remainingItems, 3, unlocked)}
          </ol>
        </details>
      ) : null}

      {unlocked ? (
        <Link className="btn btn-primary personal-report-outline-cta" href={`/la-so/${chartId}/nang-cao`}>
          Đọc lại bản chuyên sâu
        </Link>
      ) : (
        <div className="personal-report-outline-offer">
          <ul>
            <li>Đọc lại không mất thêm phí</li>
            <li>Tặng 3 câu hỏi với Cố vấn AI</li>
            {canCheckoutFull ? <li><strong>{remaining > 0 ? `Còn ${remaining} lượt đã mua` : `Từ ${formatVnd(FULL_READING_PACKAGES[0].amountVnd)}`}</strong></li> : null}
          </ul>
          {canCheckoutFull ? (
            <button
              type="button"
              className="btn btn-primary personal-report-outline-cta"
              popoverTarget={premiumReadingModalId(chartId)}
              data-ad-click={remaining === 0 ? "full_offer_clicked" : undefined}
              data-chart-id={chartId}
              data-testid="premium-reading-cta-bottom"
            >
              {remaining > 0 ? "Dùng lượt đã mua" : "Xem các gói luận giải"}
            </button>
          ) : canReadFullOverview ? (
            <p role="status">Thanh toán đang tạm dừng. Bạn có thể xem lại sau.</p>
          ) : (
            <div role="status">
              <strong>Lá số này không thuộc tài khoản của bạn</strong>
              <span>Hãy lập lá số của riêng bạn để mở nội dung cá nhân hóa.</span>
              <Link className="btn btn-primary personal-report-outline-cta" href="/lap-la-so" data-testid="premium-reading-cta-bottom">
                Lập lá số của bạn
              </Link>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
