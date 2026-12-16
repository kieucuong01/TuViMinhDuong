"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

const FREE_OVERVIEW_BLOCK_LABELS: Record<string, string> = {
  intro: "phần mở đầu",
  section_1: "năng lực thiên phú",
  section_2: "phong cách kiếm tiền",
  section_3: "môi trường làm việc",
  section_4: "vận hạn năm",
};

type FreeOverviewPollPayload = {
  status?: "ready" | "fallback";
  source?: "llm" | "seed-rules";
  jobStatus?: "completed" | "idle" | "processing" | "stale" | "failed";
  completedBlocks?: number;
  totalBlocks?: number;
  nextBlockKey?: string;
};

export function FreeOverviewRefreshTrigger({ chartId, initialCompletedBlocks, shouldRefresh }: {
  chartId: string;
  initialCompletedBlocks: number;
  shouldRefresh: boolean;
}) {
  const router = useRouter();
  const [statusText, setStatusText] = useState("Đang bổ sung lời giải thích...");
  const displayedBlocks = useRef(initialCompletedBlocks);

  useEffect(() => {
    if (!shouldRefresh) return;

    let cancelled = false;
    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    const postedBlocks = new Set<string>();

    async function startBlock(blockKey: string) {
      if (postedBlocks.has(blockKey)) return;
      postedBlocks.add(blockKey);
      try {
        const response = await fetch(`/api/charts/${encodeURIComponent(chartId)}/free-overview/process?block=${encodeURIComponent(blockKey)}`, {
          method: "POST",
          cache: "no-store",
          credentials: "same-origin",
        });
        if (!response.ok) throw new Error("free overview block queue failed");
      } catch {
        postedBlocks.delete(blockKey);
        if (!cancelled) setStatusText("Chưa tải được phần bổ sung, đang thử lại...");
      }
    }

    async function pollUntilReady(attempt = 0) {
      if (cancelled) return;
      if (attempt >= 45) {
        setStatusText("Phần bổ sung đang mất nhiều thời gian hơn bình thường. Bạn vẫn có thể đọc nội dung hiện có và quay lại sau.");
        return;
      }

      try {
        const response = await fetch(`/api/charts/${encodeURIComponent(chartId)}/free-overview?view=progress`, {
          cache: "no-store",
          credentials: "same-origin",
        });
        if (!response.ok) throw new Error("free overview progress unavailable");
        const payload = await response.json() as FreeOverviewPollPayload;
        if (cancelled) return;

        if (payload?.status === "ready" && payload?.source === "llm") {
          setStatusText("Đã có phần bổ sung, đang cập nhật nội dung...");
          router.refresh();
          return;
        }

        const completed = payload?.completedBlocks ?? 0;
        const total = payload?.totalBlocks ?? 5;
        const nextBlock = payload?.nextBlockKey || "intro";
        if ((payload?.jobStatus === "failed" || payload?.jobStatus === "stale") && nextBlock) postedBlocks.delete(nextBlock);
        const label = FREE_OVERVIEW_BLOCK_LABELS[nextBlock] || "phần tiếp theo";
        setStatusText(completed > 0
          ? `Đã bổ sung ${completed}/${total} phần, đang cập nhật ${label}...`
          : `Đang bổ sung lời giải thích cho ${label}...`);

        if (nextBlock && payload?.jobStatus !== "processing") {
          await startBlock(nextBlock);
        }

        if (!cancelled && completed > displayedBlocks.current) {
          displayedBlocks.current = completed;
          router.refresh();
        }
      } catch {
        if (!cancelled) setStatusText("Kết nối đang chậm. Bạn vẫn có thể đọc nội dung phía trên.");
      }

      if (!cancelled) {
        timeoutId = setTimeout(() => {
          void pollUntilReady(attempt + 1);
        }, 2000);
      }
    }

    void pollUntilReady();

    return () => {
      cancelled = true;
      if (timeoutId) clearTimeout(timeoutId);
    };
  }, [chartId, router, shouldRefresh]);

  return (
    <span className="free-overview-ai-status">
      {statusText}
      <span className="free-overview-writing-cursor" aria-hidden="true" />
    </span>
  );
}
