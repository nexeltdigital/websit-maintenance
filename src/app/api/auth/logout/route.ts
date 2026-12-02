import { NextResponse } from "next/server";
import { SESSION_COOKIE, getCurrentUser } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { handleApiError } from "@/lib/api";

export async function POST() {
  try {
    const user = await getCurrentUser();
    if (user) {
      await audit({ userId: user.id, action: "auth.logout", entity: "User", entityId: user.id });
    }
    const response = NextResponse.json({ ok: true });
    response.cookies.set({ name: SESSION_COOKIE, value: "", httpOnly: true, path: "/", maxAge: 0 });
    return response;
  } catch (error) {
    return handleApiError(error);
  }
}
