import { createServerClient } from "@supabase/ssr"

import { cookies } from "next/headers"

import { NextResponse } from "next/server"

import { getSupabaseConfig } from "@/lib/supabase/config"

export async function GET(request: Request) {
  const requestUrl = new URL(request.url)

  const code = requestUrl.searchParams.get("code")

  const requestedPath = requestUrl.searchParams.get("next")

  const nextPath =
    requestedPath?.startsWith("/") && !requestedPath.startsWith("//")
      ? requestedPath
      : "/dashboard"

  if (!code) {
    const failure = new URL("/auth?error=missing_code", requestUrl)

    // Supabase or the provider (e.g. the user cancelled on Google) explains
    // why there's no code; pass that on so the sign-in page can show it.
    const reason = requestUrl.searchParams.get("error_description")

    if (reason) {
      failure.searchParams.set("error_description", reason.slice(0, 300))
    }

    return NextResponse.redirect(failure)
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
    return NextResponse.redirect(
      new URL("/auth?error=callback_failed", requestUrl),
    )
  }

  return NextResponse.redirect(new URL(nextPath, requestUrl))
}
