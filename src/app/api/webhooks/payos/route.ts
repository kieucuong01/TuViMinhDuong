import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import {
  isPayOSRequestPaid,
  paidReadingOrderPayload,
  settlePaidOrder,
  verifyPayOSWebhook,
} from "@/lib/payos";
import { isQuanOrderCode, settleQuanWebhook } from "@/lib/tu-vi-quan-payment";

function payOSInteger(value: unknown) {
  const number = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
  return typeof number === "number" && Number.isSafeInteger(number) && number >= 0 ? number : null;
}

export async function POST(request: Request) {
  const payload = await request.json().catch(() => null);
  if (!payload?.data) return NextResponse.json({ error: "Invalid payload" }, { status: 400 });

  const signature = payload.signature || payload.data.signature;
  if (!verifyPayOSWebhook(payload.data, signature)) {
    return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
  }

  const orderNumber = payOSInteger(payload.data.orderCode);
  if (!orderNumber) {
    return NextResponse.json({ error: "Invalid orderCode" }, { status: 400 });
  }
  const amountPaid = payOSInteger(payload.data.amountPaid ?? payload.data.amount ?? 0);
  if (amountPaid === null) return NextResponse.json({ error: "Invalid amount" }, { status: 400 });
  const orderCode = BigInt(orderNumber);

  const db = getDb();
  if (!db) return NextResponse.json({ ok: true, mode: "demo" });

  if (isQuanOrderCode(orderCode)) {
    const settled = await settleQuanWebhook(db, orderCode, payload.data);
    return NextResponse.json({ ok: true, settled });
  }

  const order = await db.paymentOrder.findUnique({ where: { orderCode } });
  if (!order) return NextResponse.json({ ok: true, ignored: "unknown-order" });
  if ((order.paymentLinkId && payload.data.paymentLinkId !== order.paymentLinkId) ||
      (payload.data.currency !== undefined && payload.data.currency !== "VND")) {
    return NextResponse.json({ ok: true, ignored: "payment-mismatch" });
  }

  const paidStatus =
    payload.data.code === "00" ||
    payload.data.desc === "success" ||
    payload.data.status === "PAID"
      ? "PAID"
      : payload.data.status;
  const isPaid = isPayOSRequestPaid({
    status: paidStatus,
    amountPaid,
    raw: payload.data,
  }, order.amountVnd);
  if (!isPaid) {
    if (order.status !== "PAID") {
      const readingMetadata = paidReadingOrderPayload(order.rawPayload);
      let rawPayload = payload;
      if (readingMetadata) {
        const { kind, ...metadataValue } = readingMetadata;
        rawPayload = { raw: payload, [kind]: metadataValue };
      }
      await db.paymentOrder.updateMany({
        where: { id: order.id, status: { not: "PAID" } },
        data: {
          status: "FAILED",
          rawPayload,
        },
      });
    }
    return NextResponse.json({ ok: true, paid: false });
  }

  const idempotent = order.status === "PAID";
  await settlePaidOrder(db, order, payload);
  return NextResponse.json({ ok: true, idempotent });
}
