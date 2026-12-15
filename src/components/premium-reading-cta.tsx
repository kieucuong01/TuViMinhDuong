"use client";

import { Sparkles, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, type ToggleEvent } from "react";
import { checkoutFullReadingAction } from "@/app/actions";
import { useFullReadingPackageAction } from "@/app/full-reading-package-actions";
import { LoadingSubmitButton } from "@/components/loading-submit-button";
import { premiumReadingModalId } from "@/components/premium-reading-target";
import { getClientFunnelSessionId, reportFirstPartyFunnelEvent } from "@/lib/first-party-funnel-client";
import { formatVnd } from "@/lib/format";
import { FULL_READING_PACKAGES, getFullReadingPackage, type FullReadingPackage } from "@/lib/full-reading-packages";

type PremiumReadingCtaProps = {
  chartId: string;
  fullName: string;
  requiresCheckoutEmail: boolean;
  canPay: boolean;
  remaining?: number;
  initialPackageKey?: FullReadingPackage["key"];
  openOffer?: boolean;
};

function focusCheckoutOnOpen(event: ToggleEvent<HTMLElement>) {
  if (event.newState !== "open") return;
  if (event.currentTarget.querySelector('form[data-ad-method="payos"]')) {
    reportFirstPartyFunnelEvent("full_checkout_open", { tool: "full_reading", placement: "full_offer_modal" });
  }
  event.currentTarget
    .querySelector<HTMLElement>("#premium-confirm-title")
    ?.focus();
}

export function PremiumReadingCta({
  chartId,
  fullName,
  requiresCheckoutEmail,
  canPay,
  remaining = 0,
  initialPackageKey = "personal",
  openOffer = false,
}: PremiumReadingCtaProps) {
  const popover = useRef<HTMLElement>(null);
  const sessionField = useRef<HTMLInputElement>(null);
  const [packageKey, setPackageKey] = useState(initialPackageKey);
  const activePackage = getFullReadingPackage(packageKey) ?? FULL_READING_PACKAGES[0];
  const showingCheckout = canPay && remaining === 0;
  const modalId = premiumReadingModalId(chartId);
  useEffect(() => {
    if (openOffer && popover.current && !popover.current.matches(":popover-open")) popover.current.showPopover?.();
  }, [openOffer]);
  useEffect(() => {
    if (!showingCheckout) return;
    const root = popover.current?.closest("main");
    if (!root) return;

    const selector = 'button[data-ad-click^="full_offer"][popovertarget]';
    const matchesOffer = (button: HTMLElement) => button.getAttribute("popovertarget") === modalId;
    const placement = (button: HTMLElement) => button.dataset.ctaLocation || "report_outline";
    const onClick = (event: MouseEvent) => {
      const button = event.target instanceof Element ? event.target.closest<HTMLElement>(selector) : null;
      if (button && matchesOffer(button)) {
        reportFirstPartyFunnelEvent("full_offer_click", { tool: "full_reading", placement: placement(button) });
      }
    };
    root.addEventListener("click", onClick, true);

    const observed = new WeakSet<HTMLElement>();
    const visibility = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.intersectionRatio < 0.5 || !(entry.target instanceof HTMLElement)) continue;
        reportFirstPartyFunnelEvent("full_offer_view", { tool: "full_reading", placement: placement(entry.target) });
        visibility?.unobserve(entry.target);
      }
    }, { threshold: 0.5 });
    const observeOffers = () => {
      for (const button of root.querySelectorAll<HTMLElement>(selector)) {
        if (!matchesOffer(button) || observed.has(button)) continue;
        observed.add(button);
        visibility?.observe(button);
      }
    };
    observeOffers();
    const mutations = visibility ? new MutationObserver(observeOffers) : null;
    mutations?.observe(root, { childList: true, subtree: true });
    return () => {
      root.removeEventListener("click", onClick, true);
      visibility?.disconnect();
      mutations?.disconnect();
    };
  }, [modalId, showingCheckout]);

  return (
    <section
      ref={popover}
      id={modalId}
      className="premium-confirm-modal premium-confirm-popover"
      aria-labelledby="premium-confirm-title"
      popover="auto"
      data-testid="premium-reading-confirm-modal"
      onToggle={focusCheckoutOnOpen}
    >
      <button type="button" className="premium-confirm-close" aria-label="Đóng" popoverTarget={modalId} popoverTargetAction="hide">
        <X size={18} />
      </button>
      <span className="premium-confirm-icon" aria-hidden="true"><Sparkles size={26} /></span>
      <h2 id="premium-confirm-title" tabIndex={-1}>{remaining > 0 ? "Dùng lượt luận giải đã mua" : "Chọn gói luận giải"}</h2>
      {remaining > 0 ? (
        <>
          <p>Bạn còn <strong>{remaining} lượt luận giải</strong>. Dùng một lượt để mở bản luận giải 9 chương của <strong>{fullName}</strong>.</p>
          <form action={useFullReadingPackageAction} className="premium-confirm-actions">
            <input type="hidden" name="chartId" value={chartId} />
            <LoadingSubmitButton className="btn btn-primary" loadingText="Đang mở luận giải...">
              Dùng 1 lượt cho lá số này
            </LoadingSubmitButton>
            <Link href="/la-so" className="btn btn-ghost">Lá số của tôi</Link>
          </form>
        </>
      ) : showingCheckout ? (
        <>
          <p>Mỗi người có một bản luận giải 9 chương. Thanh toán một lần và đọc lại bất cứ lúc nào.</p>
          <form
        action={checkoutFullReadingAction}
        onSubmit={() => {
          if (sessionField.current) sessionField.current.value = getClientFunnelSessionId();
          reportFirstPartyFunnelEvent("full_checkout_submit", { tool: "full_reading", placement: "full_offer_modal" });
        }}
        className="premium-confirm-actions"
        data-ad-event="begin_checkout"
        data-ad-method="payos"
        data-chart-id={chartId}
        data-ad-placement="full_offer_modal"
        data-loading-message="Đang mở PayOS..."
      >
        <input type="hidden" name="chartId" value={chartId} />
        <input ref={sessionField} type="hidden" name="funnel_session_id" />
        <fieldset className="full-reading-package-options">
          <legend className="sr-only">Gói luận giải</legend>
          {FULL_READING_PACKAGES.map((pack) => (
            <label className="full-reading-package-choice" key={pack.key}>
              <input type="radio" name="packageKey" value={pack.key} checked={packageKey === pack.key} onChange={() => setPackageKey(pack.key)} />
              <span><strong>{pack.label}</strong><small>{pack.slots} bản luận giải</small></span>
              <strong className="full-reading-package-amount">{formatVnd(pack.amountVnd)}</strong>
            </label>
          ))}
        </fieldset>
        <p className="premium-confirm-package-note" aria-live="polite">
          Bản đầu tiên dành cho <strong>{fullName}</strong>.
          {activePackage.slots > 1 ? <> {activePackage.slots - 1} lượt còn lại sẽ có trong <Link href="/la-so">Lá số của tôi</Link>.</> : null}
        </p>
        {requiresCheckoutEmail ? (
          <label className="premium-confirm-email">
            <span>Email giao dịch</span>
            <input
              name="email"
              type="email"
              autoComplete="email"
              placeholder="ban@email.com"
              required
            />
            <small>Dùng để đối soát và hỗ trợ khôi phục giao dịch.</small>
          </label>
        ) : null}
        <div className="premium-confirm-price" aria-live="polite">
          <span>Tổng thanh toán</span>
          <strong>{formatVnd(activePackage.amountVnd)}</strong>
        </div>
        <LoadingSubmitButton className="btn btn-primary" loadingText="Đang mở PayOS..." data-testid="premium-reading-confirm-submit">
          Thanh toán qua PayOS
        </LoadingSubmitButton>
      </form>
        </>
      ) : <p>Thanh toán đang tạm dừng. Bạn có thể quay lại lá số và thử sau.</p>}
    </section>
  );
}
