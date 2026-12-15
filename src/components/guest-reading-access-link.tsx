"use client";

import { useState, useTransition } from "react";
import { issueGuestReadingAccessLink } from "@/app/guest-reading-access-actions";

export function GuestReadingAccessLink() {
  const [link, setLink] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, startTransition] = useTransition();

  function generateLink() {
    setNotice("");
    startTransition(async () => {
      try {
        const token = await issueGuestReadingAccessLink();
        if (token) {
          setLink(new URL(`/mo-lai-goi#${token}`, window.location.origin).href);
          return;
        }
      } catch {
        // Keep the same message for checkout eligibility and temporary failures.
      }
      setNotice("Chưa tạo được liên kết. Bạn thử lại sau ít phút.");
    });
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(link);
      setNotice("Đã sao chép liên kết mở lại.");
    } catch {
      setNotice("Bạn có thể chọn và sao chép liên kết trong ô bên dưới.");
    }
  }

  return (
    <div className="grid justify-items-start gap-3">
      <p className="text-sm leading-relaxed text-stone-700">
        Lưu liên kết để mở lại gói trên thiết bị khác. Hãy giữ riêng vì ai có liên kết cũng có thể xem gói.
      </p>
      {link ? (
        <button type="button" className="btn btn-ghost min-h-11" onClick={copyLink}>
          Sao chép liên kết
        </button>
      ) : (
        <button type="button" className="btn btn-ghost min-h-11" disabled={pending} onClick={generateLink}>
          {pending ? "Đang tạo liên kết..." : "Tạo liên kết mở lại"}
        </button>
      )}
      <p role="status" className="text-sm text-stone-700" hidden={!notice}>{notice}</p>
      {link && (
        <>
          <label className="grid w-full min-w-0 gap-1 text-sm text-stone-700">
            Liên kết mở lại gói
            <input
              className="w-full min-w-0 rounded-lg border border-stone-300 bg-white px-3 py-2 text-base"
              readOnly
              value={link}
              onFocus={(event) => event.target.select()}
            />
          </label>
          <p className="text-sm text-stone-700">Liên kết dùng trong 1 năm. Tạo liên kết mới sẽ hủy liên kết cũ.</p>
        </>
      )}
    </div>
  );
}
