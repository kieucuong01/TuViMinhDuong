"use client";

import { Sparkles, X } from "lucide-react";
import { useEffect, useRef, type ToggleEvent } from "react";
import { checkoutFullReadingAction, requestReadingAction } from "@/app/actions";
import { LoadingSubmitButton } from "@/components/loading-submit-button";
import { premiumReadingModalId } from "@/components/premium-reading-target";
import { getClientFunnelSessionId, reportFirstPartyFunnelEvent } from "@/lib/first-party-funnel-client";

type PremiumReadingCtaProps = {
  chartId: string;
  fullName: string;
  hasAdvancedReading: boolean;
  fullPriceCoins: number;
  coinBalance: number;
  requiresCheckoutEmail: boolean;
  openQuanOffer?: boolean;
};

function cashLabel(priceCoins: number) {
  return `${new Intl.NumberFormat("vi-VN").format(priceCoins * 1000)}đ`;
}

function focusCheckoutOnOpen(event: ToggleEvent<HTMLElement>) {
  if (event.newState !== "open") return;
  reportFirstPartyFunnelEvent("full_checkout_open", { tool: "full_reading", placement: "full_offer_modal" });
  event.currentTarget
    .querySelector<HTMLElement>('[name="email"], [data-testid="premium-reading-confirm-submit"]')
    ?.focus();
}

export function PremiumReadingCta({
  chartId,
  fullName,
  hasAdvancedReading,
  fullPriceCoins,
  coinBalance,
  requiresCheckoutEmail,
  openQuanOffer = false,
}: PremiumReadingCtaProps) {
  const popover = useRef<HTMLElement>(null);
  const sessionField = useRef<HTMLInputElement>(null);
  const modalId = premiumReadingModalId(chartId);
  useEffect(() => {
    if (openQuanOffer && popover.current && !popover.current.matches(":popover-open")) popover.current.showPopover?.();
  }, [openQuanOffer]);
  useEffect(() => {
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
  }, [modalId, hasAdvancedReading]);
  if (hasAdvancedReading) return null;
  const hasEnoughCoins = coinBalance >= fullPriceCoins;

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
      <p className="eyebrow">Bản FULL 9 chương cá nhân hóa</p>
      <h2 id="premium-confirm-title">{requiresCheckoutEmail ? "Nhập email để thanh toán" : openQuanOffer ? "Thanh toán qua PayOS" : "Chọn cách thanh toán"}</h2>
      <p>Lá số của <strong>{fullName}</strong> sẽ được lưu để bạn đọc lại không mất thêm phí.</p>

      <div className="premium-confirm-price">
        <span>Giá trọn gói</span>
        <strong>{cashLabel(fullPriceCoins)}{!openQuanOffer && ` (${fullPriceCoins} xu)`}</strong>
      </div>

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
        {openQuanOffer && <input type="hidden" name="payosOnly" value="1" />}
        {requiresCheckoutEmail ? (
          <label className="premium-confirm-email">
            <span>Email đối soát giao dịch</span>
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
        <LoadingSubmitButton className="btn btn-primary" loadingText="Đang mở PayOS..." data-testid="premium-reading-confirm-submit">
          Thanh toán PayOS — {cashLabel(fullPriceCoins)}
        </LoadingSubmitButton>
      </form>

      {!openQuanOffer && !requiresCheckoutEmail && hasEnoughCoins ? (
        <form
          action={requestReadingAction}
          className="premium-confirm-actions premium-confirm-coin-action"
          data-ad-event="begin_checkout"
          data-ad-method="coins"
          data-chart-id={chartId}
          data-ad-placement="full_offer_modal_coins"
          data-loading-message="Đang dùng xu..."
        >
          <input type="hidden" name="chartId" value={chartId} />
          <input type="hidden" name="type" value="FULL" />
          <input type="hidden" name="scopeKey" value="all" />
          <input type="hidden" name="next" value={`/la-so/${chartId}`} />
          <LoadingSubmitButton className="btn btn-ghost" loadingText="Đang dùng xu...">
            Dùng {fullPriceCoins} xu hiện có
          </LoadingSubmitButton>
        </form>
      ) : null}
    </section>
  );
}
