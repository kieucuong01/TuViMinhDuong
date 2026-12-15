"use server";

import { getCurrentUser, isCheckoutGuestUser, setSession } from "@/lib/auth";
import { resolveGuestReadingAccessToken, rotateGuestReadingAccessToken } from "@/lib/guest-reading-access";

export async function issueGuestReadingAccessLink() {
  return rotateGuestReadingAccessToken(await getCurrentUser());
}

export async function restoreGuestReadingAccess(formData: FormData) {
  const token = formData instanceof FormData ? formData.get("token") : null;
  if (typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(token)) return "invalid";

  const currentUser = await getCurrentUser();
  if (currentUser && !isCheckoutGuestUser(currentUser)) return "active-account";

  const guest = await resolveGuestReadingAccessToken(token);
  if (!guest) return "invalid";
  await setSession(guest);
  return "restored";
}
