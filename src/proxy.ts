import { NextResponse, type NextRequest } from "next/server";

const SESSION_COOKIE = "careeros_session";

/**
 * Coarse centralized gate for browser navigation. Server-side requireUser()
 * remains authoritative; this only prevents new app routes from silently
 * becoming public. API routes return JSON 401 from their own guards.
 */
export function proxy(request: NextRequest) {
  if (request.cookies.has(SESSION_COOKIE)) return NextResponse.next();

  const loginUrl = new URL("/login", request.url);
  loginUrl.searchParams.set("next", `${request.nextUrl.pathname}${request.nextUrl.search}`);
  return NextResponse.redirect(loginUrl);
}

export const config = {
  matcher: [
    "/",
    "/applications/:path*",
    "/companies/:path*",
    "/contacts/:path*",
    "/jobs/:path*",
    "/outreach/:path*",
    "/calendar/:path*",
    "/tasks/:path*",
    "/settings/:path*",
    "/profile/:path*",
    "/share/:path*",
  ],
};
