import { NextResponse, type NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/middleware";

const LOGIN_PATH = "/login";

// Static dev-only design reference, gated to non-production inside the page
// itself — no session or business data involved, so it doesn't need the
// auth gate below.
const PUBLIC_PATHS = ["/kitchen-sink", "/forgot-password", "/auth/confirm"];

// STEPS.md §07: "staff get Orders / Menu / Inventory. Owner and manager get
// Dashboard / Orders / Inventory / Finance / More." Counter logins (bakery,
// hot plate) are `staff` role — everything outside this set redirects them
// to Orders rather than rendering a page whose data RLS would only partly
// (or misleadingly) return. This is a UX-level gate, not the access
// boundary — RLS (see ARCHITECTURE.md Invariant 8) is what actually
// enforces staff can't read expenses/other-counter orders/etc.
const STAFF_ALLOWED_PREFIXES = ["/orders", "/menu", "/inventory", "/kitchen"];
const STAFF_LANDING_PATH = "/orders";
const MANAGER_BLOCKED_PREFIXES = ["/dashboard"];

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (PUBLIC_PATHS.includes(pathname)) {
    return NextResponse.next();
  }

  const { response, userId, supabase } = await updateSession(request);
  const isLoginPath = pathname === LOGIN_PATH;

  if (!userId) {
    if (isLoginPath) return response;
    const url = request.nextUrl.clone();
    url.pathname = LOGIN_PATH;
    return NextResponse.redirect(url);
  }

  if (isLoginPath) {
    const url = request.nextUrl.clone();
    url.pathname = "/";
    return NextResponse.redirect(url);
  }

  // profiles.active isn't checked by any RLS policy today (see LOG.md), so a
  // deactivated staff member's JWT still passes RLS — this is the only place
  // that currently enforces it, as a UX-level guard, not a security boundary.
  const { data: profile } = await supabase
    .from("profiles")
    .select("active, role")
    .eq("id", userId)
    .single();

  if (!profile?.active) {
    await supabase.auth.signOut();
    const url = request.nextUrl.clone();
    url.pathname = LOGIN_PATH;
    url.searchParams.set("error", "inactive");
    return NextResponse.redirect(url);
  }

  if (
    profile.role === "staff" &&
    !STAFF_ALLOWED_PREFIXES.some(
      (prefix) => pathname === prefix || pathname.startsWith(prefix + "/"),
    )
  ) {
    const url = request.nextUrl.clone();
    url.pathname = STAFF_LANDING_PATH;
    return NextResponse.redirect(url);
  }

  if (
    profile.role === "manager" &&
    MANAGER_BLOCKED_PREFIXES.some(
      (prefix) => pathname === prefix || pathname.startsWith(prefix + "/"),
    )
  ) {
    const url = request.nextUrl.clone();
    url.pathname = "/finance";
    return NextResponse.redirect(url);
  }

  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)"],
};
