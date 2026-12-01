import { createServerClient } from "@supabase/ssr"

import { cookies } from "next/headers"

import { NextResponse } from "next/server"

import { getSupabaseConfig } from "@/lib/supabase/config"

function getSafeNextPath(nextPath: string | null, origin: string) {
  if (!nextPath?.startsWith("/") || nextPath.startsWith("//")) {
    return "/dashboard"
  }

  const parsedPath = new URL(nextPath, origin)

  return parsedPath.origin === origin
    ? `${parsedPath.pathname}${parsedPath.search}${parsedPath.hash}`
    : "/dashboard"
}

function getInviteToken(nextPath: string | null, origin: string) {
  if (!nextPath?.startsWith("/") || nextPath.startsWith("//")) {
    return null
  }

  const nextUrl = new URL(nextPath, origin)

  return nextUrl.origin === origin && nextUrl.pathname === "/dashboard"
    ? nextUrl.searchParams.get("invite")
    : null
}

function authFailure(
  requestUrl: URL,

  error: string,

  inviteToken: string | null,

  reason?: string | null,
) {
  const failure = new URL("/auth", requestUrl)

  failure.searchParams.set("error", error)

  if (inviteToken) {
    failure.searchParams.set("invite", inviteToken)
  }

  if (reason) {
    failure.searchParams.set("error_description", reason.slice(0, 300))
  }

  return NextResponse.redirect(failure)
}

export async function GET(request: Request) {
  const requestUrl = new URL(request.url)

  const code = requestUrl.searchParams.get("code")

  const requestedPath = requestUrl.searchParams.get("next")

  const nextPath = getSafeNextPath(requestedPath, requestUrl.origin)

  const inviteToken = getInviteToken(nextPath, requestUrl.origin)

  if (!code) {
    const reason = requestUrl.searchParams.get("error_description")

    return authFailure(requestUrl, "missing_code", inviteToken, reason)
  }

  const { url, anonKey } = getSupabaseConfig()

  const cookieStore = await cookies()

  const supabase = createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll()
      },

      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value, options }) => {
          cookieStore.set(name, value, options)
        })
      },
    },
  })

  const { error } = await supabase.auth.exchangeCodeForSession(code)

  if (error) {
    return authFailure(requestUrl, "callback_failed", inviteToken)
  }

  return NextResponse.redirect(new URL(nextPath, requestUrl))
}
