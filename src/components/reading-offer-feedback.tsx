"use client";

import { useState } from "react";
import { reportFirstPartyFunnelEvent } from "@/lib/first-party-funnel-client";
import { READING_OFFER_FEEDBACK } from "@/lib/reading-offer";

export function ReadingOfferFeedback() {
  const [answered, setAnswered] = useState(false);
  if (answered) return <p role="status">Cảm ơn bạn đã góp ý.</p>;

  return (
    <details className="reading-offer-feedback">
      <summary>Bạn còn phân vân điều gì?</summary>
      <p>Chọn một ý nếu bạn muốn góp ý cho chúng tôi.</p>
      {Object.entries(READING_OFFER_FEEDBACK).map(([reason, label]) => (
        <button type="button" key={reason} onClick={() => {
          reportFirstPartyFunnelEvent("full_offer_feedback", {
            tool: "full_reading", placement: "free_overview_sample", resultBand: reason,
          });
          setAnswered(true);
        }}>{label}</button>
      ))}
    </details>
  );
}
