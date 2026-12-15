"use client";

import { useRef, useState, useTransition } from "react";
import { restoreGuestReadingAccess } from "@/app/guest-reading-access-actions";

export function GuestReadingAccessRestore() {
  const candidate = useRef("");
  const [notice, setNotice] = useState("");
  const [pending, startTransition] = useTransition();

  function restore() {
    if (window.location.hash) {
      candidate.current = window.location.hash.slice(1);
      window.history.replaceState(null, "", window.location.pathname);
    }
    if (!candidate.current) {
      setNotice("Hãy mở đúng liên kết riêng mà bạn đã lưu khi mua gói.");
      return;
    }

    setNotice("");
    startTransition(async () => {
      try {
        const formData = new FormData();
        formData.set("token", candidate.current);
        const result = await restoreGuestReadingAccess(formData);
        if (result === "restored") {
          candidate.current = "";
          window.location.replace("/la-so");
          return;
        }
        candidate.current = "";
        setNotice(result === "active-account"
          ? "Bạn đang đăng nhập. Hãy mở lại liên kết trong cửa sổ riêng tư để giữ tài khoản hiện tại."
          : "Liên kết không còn dùng được. Hãy mở liên kết mới nhất mà bạn đã lưu.");
      } catch {
        setNotice("Chưa mở được gói. Bạn thử lại sau ít phút.");
      }
    });
  }

  return (
    <div className="mt-6 grid justify-items-start gap-3">
      <button type="button" className="btn btn-primary min-h-11" disabled={pending} onClick={restore}>
        {pending ? "Đang mở gói..." : "Mở gói của tôi"}
      </button>
      <p role="status" className="text-sm text-stone-700" hidden={!notice}>{notice}</p>
    </div>
  );
}
