import Link from "next/link";
import { loginModalHref } from "@/components/login-modal-link";
import { FreeOverviewReadingExperience } from "@/components/free-overview-reading-experience";
import { FreeOverviewRefreshTrigger } from "@/components/free-overview-refresh-trigger";
import type { buildPaidReadingPreview, freeLifeTopics } from "@/lib/free-overview-engine";

type FreeOverviewPayload = {
  status: "ready" | "fallback";
  content: string;
  source?: "llm" | "seed-rules";
  jobStatus?: "completed" | "idle" | "processing" | "stale" | "failed";
  completedBlocks?: number;
  totalBlocks?: number;
  nextBlockKey?: string;
};

export function FreeOverviewLoader({
  chartId,
  fullName,
  initialOverview,
  isSignedIn = false,
  canReadFullOverview = false,
  canCheckoutFull,
  remaining,
  lifeTopics,
  paidPreview,
}: {
  chartId: string;
  fullName: string;
  initialOverview?: FreeOverviewPayload | null;
  isSignedIn?: boolean;
  canReadFullOverview?: boolean;
  canCheckoutFull: boolean;
  remaining?: number;
  lifeTopics?: ReturnType<typeof freeLifeTopics>;
  paidPreview?: ReturnType<typeof buildPaidReadingPreview>;
}) {
  if (!initialOverview?.content) {
    return (
      <div className="free-overview-error" role="status">
        <strong>Chưa tải được luận giải miễn phí.</strong>
        <span>Bạn có thể tải lại trang hoặc xem bàn lá số phía trên.</span>
      </div>
    );
  }

  const chartPath = `/la-so/${chartId}`;
  const nextPath = `${chartPath}#luan-giai`;
  const isLlmReady = initialOverview.source === "llm";
  const shouldAttemptLlm = !isLlmReady && (initialOverview.jobStatus !== "failed" || Boolean(initialOverview.nextBlockKey)) && (initialOverview.completedBlocks || 0) < (initialOverview.totalBlocks || 5);
  const hasPremiumHookPreview = initialOverview.content.includes("🔒 Nâng cấp Premium để xem:");

  return (
    <article
      className="free-reading-summary"
      data-ad-view="free_overview_viewed"
      data-ad-depth={canReadFullOverview || hasPremiumHookPreview ? "4" : "2"}
      data-chart-id={chartId}
    >
      <FreeOverviewReadingExperience
        content={initialOverview.content}
        fullName={fullName}
        chartId={chartId}
        canCheckoutFull={canCheckoutFull}
        remaining={remaining}
        lifeTopics={lifeTopics}
        paidPreview={paidPreview}
      />

      {shouldAttemptLlm ? (
        <section className="free-overview-personalizing" role="status" aria-live="polite" data-ad-view="free_overview_loading" data-chart-id={chartId}>
          <FreeOverviewRefreshTrigger key={chartId} chartId={chartId} initialCompletedBlocks={initialOverview.completedBlocks ?? 0} shouldRefresh />
          <div>
            <strong>Đang bổ sung lời giải thích cho từng phần...</strong>
            <span>Bạn có thể đọc ngay nội dung phía trên. Các phần bổ sung sẽ tự cập nhật tại đây.</span>
          </div>
          <div className="free-overview-personalizing-dots" aria-hidden="true"><i /><i /><i /></div>
        </section>
      ) : null}

      {!canReadFullOverview && !isSignedIn && !canCheckoutFull ? (
        <section
          className="free-overview-guest-gate"
          aria-labelledby="free-overview-login-title"
          data-ad-view="login_gate_viewed"
          data-chart-id={chartId}
        >
          <div>
            <h2 id="free-overview-login-title">Đăng nhập để lưu lá số của {fullName}</h2>
            <p className="free-overview-login-copy">Lưu lá số vào tài khoản để dễ tìm lại lần sau. Bạn có thể dùng email hoặc Google.</p>
          </div>
          <Link
            className="btn btn-primary"
            href={loginModalHref(chartPath, undefined, nextPath)}
            scroll={false}
            data-ad-click="login_gate_clicked"
            data-chart-id={chartId}
          >
            Đăng nhập để lưu lá số
          </Link>
        </section>
      ) : !canReadFullOverview && !canCheckoutFull ? (
        <section className="free-overview-guest-gate" aria-labelledby="free-overview-access-title" role="status">
          <div>
            <p className="eyebrow">Quyền riêng tư của lá số</p>
            <h2 id="free-overview-access-title">Lá số này không thuộc tài khoản của bạn</h2>
            <p className="free-overview-login-copy">
              Bạn vẫn có thể đọc phần tổng quan miễn phí được chia sẻ. Hãy lập lá số của riêng bạn để lưu và mở nội dung cá nhân hóa.
            </p>
          </div>
          <Link className="btn btn-primary" href="/lap-la-so">
            Lập lá số của bạn
          </Link>
        </section>
      ) : null}
    </article>
  );
}
