import Link from "next/link";
import { Sparkles } from "lucide-react";
import { getFeaturePrices, getOperationSettings } from "@/lib/data";
import { formatCoins, formatVnd } from "@/lib/format";
import { FULL_READING_PACKAGES } from "@/lib/full-reading-packages";
import { routeMetadata } from "@/lib/metadata";
import { offerCatalogJsonLd, webPageJsonLd } from "@/lib/seo";

const title = "Bảng giá luận giải tử vi";
const description = "Chọn gói luận giải tử vi 9 chương cho 1, 3 hoặc 6 người. Thanh toán một lần qua PayOS và đọc lại khi cần.";

export const metadata = routeMetadata({
  title,
  description,
  path: "/pricing",
  imageSubtitle: "Luận giải 9 chương cho 1, 3 hoặc 6 người",
});

const scopedFeatures = [
  { type: "PALACE", label: "Luận cung" },
  { type: "DAI_VAN", label: "Đại vận" },
  { type: "TIEU_VAN", label: "Tiểu vận" },
  { type: "NGUYET_VAN", label: "Nguyệt vận" },
  { type: "NHAT_VAN", label: "Nhật vận" },
] as const;

export default async function PricingPage() {
  const [operationSettings, featurePrices] = await Promise.all([getOperationSettings(), getFeaturePrices()]);
  const canPay = operationSettings.paymentsEnabled && operationSettings.paidReadingsEnabled;
  const canTopUp = operationSettings.paymentsEnabled && operationSettings.coinTopupEnabled;
  const pageLd = webPageJsonLd({
    name: title,
    description,
    url: "/pricing",
    breadcrumb: [
      { name: "Trang chủ", url: "/" },
      { name: "Bảng giá", url: "/pricing" },
    ],
  });
  const offerCatalogLd = offerCatalogJsonLd({
    name: title,
    description,
    url: "/pricing",
    offers: FULL_READING_PACKAGES.map((pack) => ({
      name: pack.label,
      description: `${pack.slots} bản luận giải tử vi 9 chương, mỗi người một bản.`,
      priceVnd: pack.amountVnd,
    })),
  });

  return (
    <main className="pricing-hero">
      <script id="pricing-page-jsonld" type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(pageLd) }} />
      {canPay ? <script id="pricing-offer-jsonld" type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(offerCatalogLd) }} /> : null}
      <section className="section" aria-labelledby="reading-pricing-title">
        <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8">
          <h1 id="reading-pricing-title" className="section-title">Bảng giá luận giải tử vi</h1>
          <p className="mt-4 max-w-2xl text-lg leading-8 text-stone-700">
            Mỗi người có một bản luận giải 9 chương viết theo lá số riêng. Thanh toán một lần qua PayOS và đọc lại mà không cần đăng nhập.
          </p>
          <ul className="mt-6 grid gap-3 md:grid-cols-3">
            {FULL_READING_PACKAGES.map((pack) => (
              <li key={pack.key} className="pricing-card">
                <h2>{pack.label}</h2>
                <p>{pack.slots} bản luận giải</p>
                <strong className="mt-3 block text-3xl font-black text-orange-800">{formatVnd(pack.amountVnd)}</strong>
              </li>
            ))}
          </ul>
          <div className="mt-6 max-w-2xl">
            <p className="text-base leading-7 text-stone-700">
              Lập lá số miễn phí trước, sau đó chọn gói ngay trên lá số. Với gói Gia đình hoặc Nhóm, bạn có thể dùng các lượt còn lại trong Lá số của tôi.
            </p>
            {!canPay ? <p className="alert mt-4" role="status">Thanh toán đang tạm dừng. Bạn vẫn có thể lập lá số miễn phí.</p> : null}
            <Link href="/lap-la-so" className="btn btn-primary btn-large mt-5">
              <Sparkles size={20} aria-hidden="true" /> Lập lá số miễn phí
            </Link>
          </div>
        </div>
      </section>

      {operationSettings.paidReadingsEnabled ? (
        <section className="pb-16" aria-labelledby="scoped-pricing-title">
          <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8">
            <details className="panel">
              <summary id="scoped-pricing-title" className="min-h-11 cursor-pointer py-2 text-lg font-black">Giá xem từng cung và từng vận</summary>
              <p className="mb-3 text-stone-700">Bạn có thể dùng xu để mở riêng các mục dưới đây.</p>
              <dl className="divide-y divide-orange-100">
                {scopedFeatures.map(({ type, label }) => (
                  <div key={type} className="flex items-center justify-between gap-3 py-2">
                    <dt>{label}</dt>
                    <dd className="font-bold text-orange-800">{formatCoins(featurePrices[type].priceCoins)}</dd>
                  </div>
                ))}
              </dl>
              {canTopUp ? <Link href="/nap-xu" className="btn btn-ghost mt-4" prefetch={false}>Nạp xu để xem từng mục</Link> : null}
            </details>
          </div>
        </section>
      ) : null}
    </main>
  );
}
