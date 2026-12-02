// Server-side only: route handlers and server components import this file.
import { createServerClient } from "@supabase/ssr"

import { createClient } from "@supabase/supabase-js"

import { cookies } from "next/headers"

import { getSupabaseConfig } from "./config"

/** Supabase client acting as the signed-in user (reads the auth cookies). */
export async function createUserClient() {
  const { url, anonKey } = getSupabaseConfig()

  const cookieStore = await cookies()

  return createServerClient(url, anonKey, {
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
}

const serverAuthOptions = {
  autoRefreshToken: false,

  persistSession: false,

  detectSessionInUrl: false,
} as const

/**
 * Supabase client with the service role key, or null when
 * SUPABASE_SERVICE_ROLE_KEY isn't set. Never expose this to the browser.
 */
export function createAdminClient() {
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY

  if (!serviceRoleKey) return null

  const { url } = getSupabaseConfig()

  return createClient(url, serviceRoleKey, { auth: serverAuthOptions })
}

/**
 * Anonymous client whose email links come back with the session in the URL
 * fragment, so they can be opened in any browser (no PKCE verifier needed).
 */
export function createEmailLinkClient() {
  const { url, anonKey } = getSupabaseConfig()

  return createClient(url, anonKey, {
    auth: { ...serverAuthOptions, flowType: "implicit" },
  })
}
