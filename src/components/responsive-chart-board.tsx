"use client";

import { useId, useState, type ReactNode } from "react";

export function ResponsiveChartBoard({ children }: { children: ReactNode }) {
  const [expanded, setExpanded] = useState(false);
  const boardId = useId();

  return (
    <div className="responsive-chart-board">
      <button
        type="button"
        className="responsive-chart-board-toggle md:hidden"
        aria-expanded={expanded}
        aria-controls={boardId}
        onClick={() => setExpanded(!expanded)}
      >
        {expanded ? "Thu gọn bàn lá số" : "Xem bàn lá số 12 cung"}
      </button>
      <noscript>
        <style>{".responsive-chart-board-toggle { display: none } .responsive-chart-board .chart-frame { display: block }"}</style>
      </noscript>
      <div id={boardId} className={`chart-frame ${expanded ? "" : "hidden"} md:block`}>
        <div className="min-w-[980px] md:min-w-0">{children}</div>
      </div>
    </div>
  );
}
