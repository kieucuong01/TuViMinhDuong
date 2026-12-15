"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { getOperationSettings, getReadingJobByScope } from "@/lib/data";
import { getDb } from "@/lib/db";
import { redeemFullReadingPackage } from "@/lib/full-reading-entitlements";
import { retryPaidFullReading } from "@/lib/payos";

function requireChartId(formData: FormData) {
  const chartId = String(formData.get("chartId") || "").trim();
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(chartId)) redirect("/la-so?checkout=invalid");
  return chartId;
}

function goToReading(chartId: string, readingId: string) {
  redirect(`/la-so/${chartId}/nang-cao?reading=${encodeURIComponent(readingId)}`);
}

export async function useFullReadingPackageAction(formData: FormData) {
  const chartId = requireChartId(formData);
  const nextPath = `/la-so/${chartId}`;
  const [user, settings] = await Promise.all([getCurrentUser(), getOperationSettings()]);
  if (!user) redirect(`${nextPath}?checkout=forbidden`);
  if (!settings.paidReadingsEnabled) redirect(`${nextPath}?checkout=disabled`);

  const result = await redeemFullReadingPackage(user.id, chartId);
  if (result.status !== "opened") {
    redirect(`${nextPath}?checkout=${result.status === "forbidden" ? "forbidden" : "package-empty"}`);
  }
  revalidatePath("/la-so");
  goToReading(chartId, result.readingId);
}

export async function retryFullReadingAction(formData: FormData) {
  const chartId = requireChartId(formData);
  const nextPath = `/la-so/${chartId}`;
  const [user, settings] = await Promise.all([getCurrentUser(), getOperationSettings()]);
  const db = getDb();
  if (!db || !user || !settings.paidReadingsEnabled) redirect(`${nextPath}?checkout=retry-unavailable`);

  const job = await getReadingJobByScope(user.id, chartId, "FULL", "all");
  if (job?.status === "PENDING" || job?.status === "COMPLETED") goToReading(chartId, job.id);
  const retried = job ? await retryPaidFullReading(db, user.id, chartId, job) : null;
  if (!retried?.readingId) redirect(`${nextPath}?checkout=retry-unavailable`);
  revalidatePath(`${nextPath}/nang-cao`);
  goToReading(chartId, retried.readingId);
}
