import { createHash, randomBytes } from "node:crypto"

import { NextResponse } from "next/server"

import { getErrorMessage } from "@/lib/error-message"

import { isChurchRole } from "@/lib/permissions"

import {
  createAdminClient,
  createEmailLinkClient,
  createUserClient,
} from "@/lib/supabase/server"

type InviteResponse = {
  link: string

  emailed: boolean

  emailError?: string
}

function errorResponse(message: string, status: number) {
  return NextResponse.json({ error: message }, { status })
}

/**
 * Sends the invite email. New people get Supabase's "Invite user" email when
 * the service role key is set (or a sign-up confirmation otherwise); people
 * who already have a ChurchQuest login get a magic link. Every link lands on
 * /invite/accept already signed in with a confirmed email.
 */
async function sendInviteEmail(email: string, redirectTo: string) {
  const admin = createAdminClient()

  if (admin) {
    const { error } = await admin.auth.admin.inviteUserByEmail(email, {
      redirectTo,
    })

    if (!error) return

    if (error.code !== "email_exists") throw error
  }

  const linkClient = createEmailLinkClient()

  const { error } = await linkClient.auth.signInWithOtp({
    email,

    options: { emailRedirectTo: redirectTo, shouldCreateUser: true },
  })

  if (error) throw error
}

export async function POST(request: Request) {
  let body: unknown

  try {
    body = await request.json()
  } catch {
    return errorResponse("The invite details are invalid.", 400)
  }

  const details = (body ?? {}) as Record<string, unknown>

  const email =
    typeof details.email === "string" ? details.email.trim().toLowerCase() : ""

  const role = details.role

  if (!email || !isChurchRole(role)) {
    return errorResponse("The invite details are invalid.", 400)
  }

  const supabase = await createUserClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return errorResponse("Sign in before inviting a member.", 401)
  }

  const token = randomBytes(32).toString("hex")

  const tokenHash = createHash("sha256").update(token).digest("hex")

  // Permission checks (role, Super Admin rules, existing members) live in
  // this database function, which runs as the signed-in admin.
  const { error: inviteError } = await supabase.rpc("create_church_invite", {
    p_email: email,

    p_role: role,

    p_token_hash: tokenHash,
  })

  if (inviteError) {
    return errorResponse(
      getErrorMessage(inviteError, "Unable to create the invite."),
      400,
    )
  }

  const origin = new URL(request.url).origin

  // The email rides along so the sign-up form can fill it in.
  const link = new URL(
    `/invite/${token}?${new URLSearchParams({ email })}`,
    origin,
  ).toString()

  const redirectTo = new URL(
    `/invite/accept?${new URLSearchParams({ invite: token })}`,
    origin,
  ).toString()

  const response: InviteResponse = { link, emailed: false }

  try {
    await sendInviteEmail(email, redirectTo)

    response.emailed = true
  } catch (error) {
    response.emailError = getErrorMessage(
      error,
      "The invite email could not be sent.",
    )
  }

  return NextResponse.json(response)
}
