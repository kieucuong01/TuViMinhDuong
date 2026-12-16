import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { BookOpenText, CalendarRange, Compass, Layers3, ShieldCheck } from "lucide-react";
import { ChartBoard, MobileChartReader } from "@/components/chart-board";
import { ResponsiveChartBoard } from "@/components/responsive-chart-board";
import { getAnyCompletedReading, getCachedReading, getChart, getFeaturePrices, getFreeOverviewStatus, getOperationSettings, getReadingById, getReadingJobByScope } from "@/lib/data";
import { getCurrentUser, isCheckoutGuestUser, type SessionUser } from "@/lib/auth";
import { FeedbackActions } from "@/components/feedback-actions";
import { PromptChips } from "@/components/prompt-chips";
import { ReadingTabs } from "@/components/reading-tabs";
import { DeferredAssistantWidget } from "@/components/deferred-assistant-widget";
import { FateTabs, type FateView } from "@/components/fate-tabs";
import { DailyFateView, MajorFateView, MinorFateView, MonthlyFateView } from "@/components/fate-views";
import { PalaceFateView } from "@/components/palace-fate-view";
import { WealthFortuneView } from "@/components/wealth-fortune-view";
import { YearlyFortune2026View } from "@/components/yearly-fortune-2026-view";
import { PremiumReadingCta } from "@/components/premium-reading-cta";
import { DeferredChartActionPanel } from "@/components/deferred-chart-action-panel";
import { ChartRetentionPanel } from "@/components/chart-retention-panel";
import { PaywallPopup } from "@/components/paywall-popup";
import { FreeOverviewLoader } from "@/components/free-overview-loader";
import { buildPaidReadingPreview, freeLifeTopics } from "@/lib/free-overview-engine";
import { getFullReadingPackage } from "@/lib/full-reading-packages";
import { getFullReadingPackageRemaining } from "@/lib/full-reading-entitlements";
import { QuanChartLink } from "@/components/quan-chart-link";
import { ReadingHashScrollRestorer } from "@/components/reading-detail-cta";
import { MarkdownContent } from "@/components/markdown-content";
import { buildFreeOverviewTeaser, countVisibleMarkdownWords } from "@/lib/free-overview-presentation";
import { PersonalizedReportOutline } from "@/components/personalized-report-outline";
import { AiDiscoverySurvey } from "@/components/ai-discovery-survey";
import { buildPersonalizedReportOutline } from "@/lib/chart-evidence";
import { listAssistantQuestions } from "@/lib/chart-assistant-store";
import type { AssistantAccess } from "@/components/assistant-widget";
import type { TuViChart } from "@/lib/chart";

export const metadata: Metadata = {
  title: "Lá số tử vi",
  robots: { index: false, follow: false },
};

const readingLabels = {
  FULL: "Luận giải toàn bộ",
  PALACE: "Luận cung",
  DAI_VAN: "Đại vận",
  TIEU_VAN: "Tiểu vận",
  NGUYET_VAN: "Nguyệt vận",
  NHAT_VAN: "Nhật vận",
} as const;

function checkoutNotice(checkout?: string, status?: string) {
  if (status === "cancelled") return "Thanh toán đã được hủy. Lá số của bạn vẫn được giữ nguyên và bạn có thể thử lại khi sẵn sàng.";
  if (checkout === "pending") return "PayOS chưa xác nhận giao dịch. Lá số sẽ được mở sau khi thanh toán được xác nhận.";
  if (checkout === "disabled") return "Thanh toán đang tạm dừng. Bạn có thể quay lại lá số và thử sau.";
  if (checkout === "email-invalid") return "Email chưa hợp lệ. Vui lòng kiểm tra email trước khi thanh toán.";
  if (checkout === "package-empty") return "Bạn đã dùng hết số lượt luận giải. Bạn có thể chọn một gói mới.";
  if (checkout === "retry-unavailable") return "Chưa thể tạo lại bản luận giải. Vui lòng thử lại sau.";
  if (checkout) return "Chưa thể mở luận giải cho lá số này. Bạn có thể tải lại trang rồi thử lại.";
  return "";
}

function palaceSummary(chart: TuViChart, name: string) {
  const palace = chart.palaces.find((item) => item.name === name);
  return palace ? `${palace.name} tại ${palace.branch}` : `${name} đang cập nhật`;
}

async function getViewerFullReading(user: SessionUser, chartId: string) {
  return (await getCachedReading(user.id, chartId, "FULL", "all"))
    ?? (user.role === "ADMIN" ? await getAnyCompletedReading(chartId, "FULL", "all") : null);
}

function ChartReadingGuide({ chartId, chart, canUsePaidFateViews }: { chartId: string; chart: TuViChart; canUsePaidFateViews: boolean }) {
  const menh = chart.palaces.find((palace) => palace.isMenh);
  const than = chart.palaces.find((palace) => palace.isThan);
  const palaceHref = canUsePaidFateViews ? `/la-so/${chartId}?view=luan-cung` : "#chart-palaces";
  const fateHref = canUsePaidFateViews ? `/la-so/${chartId}?view=dai-van` : "#luan-giai";
  const items = [
    {
      icon: ShieldCheck,
      title: "1. Nắm trục Mệnh - Thân",
      detail: `${menh ? `Mệnh tại ${menh.branch}` : "Mệnh đang cập nhật"}; ${than ? `Thân cư ${than.name}` : "Thân đang cập nhật"}. Đây là nền để đọc các cung còn lại.`,
      href: "#luan-giai",
      cta: "Đọc tổng quan",
    },
    {
      icon: Layers3,
      title: "2. Soi đúng cung đang cần",
      detail: `${palaceSummary(chart, "Quan Lộc")} và ${palaceSummary(chart, "Tài Bạch")} giúp đọc việc làm, tiền bạc theo cùng một cụm.`,
      href: palaceHref,
      cta: canUsePaidFateViews ? "Chọn cung" : "Xem 12 cung",
    },
    {
      icon: CalendarRange,
      title: `3. Đặt trong năm ${chart.input.viewYear}`,
      detail: "Đại vận là nền dài hạn; tiểu vận, nguyệt vận và nhật vận chỉ nên mở khi bạn có việc cụ thể cần đối chiếu.",
      href: fateHref,
      cta: canUsePaidFateViews ? "Xem vận" : "Đọc trước tổng quan",
    },
    {
      icon: BookOpenText,
      title: "4. Mở luận giải khi thật sự cần",
      detail: "Bản miễn phí giúp định hướng; bản FULL đi sâu hơn theo từng chương, không bắt bạn trả tiền trước khi thấy lá số.",
      href: "#luan-giai",
      cta: "Xem phần luận",
    },
  ];

  return (
    <section className="chart-reading-guide" aria-labelledby="chart-reading-guide-title">
      <div className="chart-reading-guide-head">
        <div>
          <p className="eyebrow">Cách đọc lá số này</p>
          <h2 id="chart-reading-guide-title">Đọc theo tầng, đừng đọc rời từng ô</h2>
        </div>
        <a href="#luan-giai" className="btn btn-ghost">
          Đi tới luận giải <Compass size={18} />
        </a>
      </div>
      <div className="chart-reading-guide-grid">
        {items.map((item) => {
          const Icon = item.icon;
          return (
            <a key={item.title} href={item.href} className="chart-reading-guide-card">
              <span><Icon size={22} /></span>
              <strong>{item.title}</strong>
              <p>{item.detail}</p>
              <em>{item.cta}</em>
            </a>
          );
        })}
      </div>
    </section>
  );
}

export default async function ChartPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ created?: string; reading?: string; view?: string; checkout?: string; status?: string; offer?: string }>;
}) {
  const { id } = await params;
  const query = await searchParams;
  const [record, user, operationSettings] = await Promise.all([
    getChart(id),
    getCurrentUser(),
    getOperationSettings(),
  ]);
  if (!record) notFound();
  const canReadFullOverview = Boolean(user && (user.role === "ADMIN" || record.userId === user.id));
  const paidFeaturesVisible = operationSettings.paidReadingsEnabled || user?.role === "ADMIN";
  const requiresCheckoutEmail = !user || isCheckoutGuestUser(user);
  const canManageFull = Boolean(
    paidFeaturesVisible
    && (
      user?.role === "ADMIN"
      || (record.userId ? record.userId === user?.id : !user)
    ),
  );
  const canUsePaidFateViews = paidFeaturesVisible && canReadFullOverview;
  const visibleViews: FateView[] = canUsePaidFateViews
    ? ["la-so", "nam-2026", "tai-loc", "luan-cung", "dai-van", "tieu-van", "nguyet-van", "nhat-van"]
    : ["la-so", "nam-2026", "tai-loc"];
  const activeView: FateView = visibleViews.includes(query.view as FateView) ? (query.view as FateView) : "la-so";
  const isScopedReadingView = ["nam-2026", "tai-loc", "luan-cung", "dai-van", "tieu-van", "nguyet-van", "nhat-van"].includes(activeView);

  const [featurePrices, selectedReadingCandidate, viewerFullReading, fullJob, remaining] = await Promise.all([
    paidFeaturesVisible ? getFeaturePrices() : Promise.resolve(null),
    canReadFullOverview && user && query.reading && !isScopedReadingView
      ? getReadingById(user.id, query.reading)
      : Promise.resolve(null),
    canReadFullOverview && user ? getViewerFullReading(user, id) : Promise.resolve(null),
    canManageFull && user && !isScopedReadingView ? getReadingJobByScope(user.id, id, "FULL", "all") : Promise.resolve(null),
    canManageFull && user && !isScopedReadingView ? getFullReadingPackageRemaining(user.id) : Promise.resolve(0),
  ]);
  const selectedReading = selectedReadingCandidate?.chartId === id ? selectedReadingCandidate : null;
  const fullReading = isScopedReadingView ? null : viewerFullReading;
  const activeReading = selectedReading || fullReading;
  const hasAdvancedReading = Boolean(fullReading);
  const hasPaidFullJob = Boolean(fullJob?.promptMeta && typeof fullJob.promptMeta === "object" && "paymentOrderId" in fullJob.promptMeta);
  const existingFullJob = !viewerFullReading && fullJob && (fullJob.status === "PENDING" || (fullJob.status === "FAILED" && hasPaidFullJob)) ? fullJob : null;
  const canPay = canManageFull && operationSettings.paymentsEnabled;
  const canCheckoutFull = canManageFull && (canPay || remaining > 0) && !existingFullJob && !viewerFullReading;
  const canShowPaidPreview = canCheckoutFull;
  const initialPackageKey = query.offer ? getFullReadingPackage(query.offer)?.key : undefined;
  const assistantFullReading = viewerFullReading;
  const assistantHistory = user && assistantFullReading ? await listAssistantQuestions(user.id, id) : [];
  const assistantRemaining = Math.max(0, 3 - assistantHistory.length);
  const assistantAccess: AssistantAccess = !user
    ? { status: "login-required", remaining: 0, history: [] }
    : !assistantFullReading
      ? { status: "full-required", remaining: 0, history: [] }
      : {
          status: assistantRemaining > 0 ? "ready" : "exhausted",
          remaining: assistantRemaining,
          history: assistantHistory,
        };
  const reportOutline = buildPersonalizedReportOutline(record.chart);
  const paymentNotice = checkoutNotice(query.checkout, query.status);
  const activeLabel = activeReading ? readingLabels[activeReading.type] : "Luận giải tổng quan";
  const freeOverviewStatus = activeReading || isScopedReadingView ? null : getFreeOverviewStatus(record.chart);
  const restrictedOverviewContent = !canReadFullOverview && freeOverviewStatus?.content
    ? buildFreeOverviewTeaser(freeOverviewStatus.content)
    : null;
  const visibleFreeOverviewStatus = !canReadFullOverview && freeOverviewStatus
    ? { ...freeOverviewStatus, content: restrictedOverviewContent || "", wordCount: countVisibleMarkdownWords(restrictedOverviewContent || "") }
    : freeOverviewStatus;

  return (
    <main className="chart-page" data-testid="chart-page">
      <ReadingHashScrollRestorer />
      <FateTabs chartId={id} active={activeView} visibleViews={visibleViews} />

      <div className="mx-auto max-w-6xl px-3 pb-10 sm:px-6 lg:px-8">
        {activeView === "dai-van" && featurePrices ? <MajorFateView chartId={id} chart={record.chart} user={user} activeReadingId={query.reading} featurePrices={featurePrices} /> : null}
        {activeView === "luan-cung" && featurePrices ? <PalaceFateView chartId={id} chart={record.chart} user={user} activeReadingId={query.reading} featurePrices={featurePrices} /> : null}
        {activeView === "tieu-van" && featurePrices ? <MinorFateView chartId={id} chart={record.chart} user={user} activeReadingId={query.reading} featurePrices={featurePrices} /> : null}
        {activeView === "nguyet-van" && featurePrices ? <MonthlyFateView chartId={id} chart={record.chart} user={user} activeReadingId={query.reading} featurePrices={featurePrices} /> : null}
        {activeView === "nhat-van" && featurePrices ? <DailyFateView chartId={id} chart={record.chart} user={user} activeReadingId={query.reading} featurePrices={featurePrices} /> : null}
        {activeView === "nam-2026" ? <YearlyFortune2026View chartId={id} chart={record.chart} /> : null}
        {activeView === "tai-loc" ? <WealthFortuneView chartId={id} chart={record.chart} /> : null}
        {isScopedReadingView ? null : (
        <>
        <div className="chart-titlebar">
          <h1>Tổng quan lá số của {record.chart.input.fullName}</h1>
        </div>
        {paymentNotice ? <p className="chart-checkout-notice" role="status">{paymentNotice}</p> : null}
        {activeView === "la-so" && <nav id="chon-cach-xem" className="chart-reading-choices" aria-label="Chọn cách xem lá số">
          <div className="chart-reading-main-links">
            <a href="#luan-giai" className="btn btn-primary">{activeReading ? "Đọc luận giải" : "Đọc luận giải miễn phí"}</a>
            {canShowPaidPreview && visibleFreeOverviewStatus?.content ? (
              <a href="#doc-thu-ban-chuyen-sau" className="btn btn-ghost">Đọc thử bản chuyên sâu</a>
            ) : null}
          </div>
          <div className="chart-reading-other-links">
            <a href="#chart-palaces" className="chart-reading-jump">Xem bàn lá số 12 cung</a>
            {(!record.userId || record.userId === user?.id || user?.role === "ADMIN")
              ? <QuanChartLink input={record.chart.input} />
              : <Link href="/tu-vi-quan?visit=tuvi" className="btn btn-ghost" prefetch={false}>Xem trực tiếp 3D</Link>}
          </div>
        </nav>}

        <details className="mb-4">
          <summary className="chart-reading-jump">Hướng dẫn đọc bàn lá số</summary>
          <ChartReadingGuide chartId={id} chart={record.chart} canUsePaidFateViews={canUsePaidFateViews} />
        </details>

        <div id="chart-palaces">
          <MobileChartReader chart={record.chart} />

          <ResponsiveChartBoard><ChartBoard chart={record.chart} /></ResponsiveChartBoard>
        </div>

        <DeferredChartActionPanel chartId={id} chart={record.chart} />

        <div className="chart-quick-panels">
          {canUsePaidFateViews ? (
            <PromptChips
              chartId={id}
              chart={record.chart}
              className="rounded-2xl border border-orange-100 bg-white/85 p-4 shadow-sm backdrop-blur"
            />
          ) : null}
          <aside className="panel chart-quick-info">
            <p className="eyebrow">Thông tin nhanh</p>
            <dl className="info-list">
              <div><dt>Âm lịch</dt><dd>{record.chart.lunar.day}/{record.chart.lunar.month}/{record.chart.lunar.year}</dd></div>
              <div><dt>Can chi năm</dt><dd>{record.chart.canChi.year}</dd></div>
              <div><dt>Mệnh</dt><dd>{record.chart.menh}</dd></div>
              <div><dt>Thân</dt><dd>{record.chart.than}</dd></div>
              <div><dt>Cục</dt><dd>{record.chart.cuc}</dd></div>
            </dl>
          </aside>
        </div>

        <section className="panel reading-content-panel mt-8" id="luan-giai" data-testid="free-reading-panel">
          <p className="eyebrow">{activeLabel}</p>
          {activeReading ? (
            <>
              <MarkdownContent content={activeReading.content} />
              <FeedbackActions label={activeLabel.toLowerCase()} />
            </>
          ) : (
            <>
              <FreeOverviewLoader
                chartId={id}
                fullName={record.chart.input.fullName}
                initialOverview={visibleFreeOverviewStatus}
                lifeTopics={freeLifeTopics(record.chart)}
                isSignedIn={Boolean(user)}
                canReadFullOverview={canReadFullOverview}
                canCheckoutFull={canShowPaidPreview}
                remaining={remaining}
                paidPreview={canShowPaidPreview ? buildPaidReadingPreview(record.chart) : null}
              />
            </>
          )}
        </section>

        {query.created === "1" ? <div className="mt-5"><AiDiscoverySurvey chartId={id} /></div> : null}
        {existingFullJob ? (
          <section className="panel mt-6" aria-labelledby="existing-full-job-title">
            <h2 id="existing-full-job-title" className="text-xl font-black">
              {existingFullJob.status === "PENDING" ? "Bản luận giải đang được tạo" : "Bản luận giải cần tạo lại"}
            </h2>
            <Link href={`/la-so/${id}/nang-cao?reading=${encodeURIComponent(existingFullJob.id)}`} className="btn btn-primary mt-4">
              {existingFullJob.status === "PENDING" ? "Xem tiến độ" : "Mở bản luận giải để thử lại"}
            </Link>
          </section>
        ) : <ChartRetentionPanel
          chartId={id}
          isSignedIn={Boolean(user)}
          canCheckoutFull={canCheckoutFull}
          hasAdvancedReading={hasAdvancedReading}
          advancedReadingId={viewerFullReading?.id}
          remaining={remaining}
        />}

        {paidFeaturesVisible ? (
          <>
            {!existingFullJob ? <PersonalizedReportOutline
              chartId={id}
              items={reportOutline}
              unlocked={hasAdvancedReading}
              remaining={remaining}
              canReadFullOverview={canReadFullOverview}
              canCheckoutFull={canCheckoutFull}
            /> : null}
            {canReadFullOverview && featurePrices ? <ReadingTabs chartId={id} chart={record.chart} featurePrices={featurePrices} /> : null}
            {canCheckoutFull ? <PremiumReadingCta chartId={id} fullName={record.chart.input.fullName} requiresCheckoutEmail={requiresCheckoutEmail} canPay={canPay} remaining={remaining} initialPackageKey={initialPackageKey} openOffer={!paymentNotice && (query.offer === "quan-payos" || Boolean(initialPackageKey))} /> : null}
          </>
        ) : null}
        </>
        )}
      </div>
      <Suspense fallback={null}>
        <PaywallPopup />
      </Suspense>
      {!(canShowPaidPreview && visibleFreeOverviewStatus?.content) && (
        <DeferredAssistantWidget chartId={id} initialAccess={assistantAccess} />
      )}
    </main>
  );
}
