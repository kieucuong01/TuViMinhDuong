import type { Metadata } from "next";
import { GuestReadingAccessRestore } from "./restore";

export const metadata: Metadata = {
  title: "Mở lại gói luận giải",
  alternates: { canonical: "/mo-lai-goi" },
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function GuestReadingAccessPage() {
  return (
    <main className="auth-shell">
      <section className="auth-card mx-auto w-full max-w-xl">
        <h1>Mở lại gói luận giải</h1>
        <p className="mt-3 text-base leading-relaxed text-stone-700">
          Mở danh sách lá số và các bản luận giải đã mua bằng liên kết riêng của bạn.
        </p>
        <GuestReadingAccessRestore />
      </section>
    </main>
  );
}
