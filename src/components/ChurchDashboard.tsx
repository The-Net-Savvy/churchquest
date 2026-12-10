"use client"

import { useEffect, useState } from "react"

import ChurchSetupForm from "@/components/ChurchSetupForm"

import DashboardPage, { DashboardLoading } from "@/components/DashboardPage"

import {
  createChurch,
  uploadChurchLogo,
  type ChurchProfile,
} from "@/lib/church-profile"

import { getErrorMessage } from "@/lib/error-message"

import { hashChurchInviteToken } from "@/lib/church-invite"

import { isChurchRole, type ChurchRole } from "@/lib/permissions"

import { clearPendingLogo, getPendingLogo } from "@/lib/pending-logo"

import { createClient } from "@/lib/supabase/client"

import styles from "./AuthPage.module.css"

type DashboardState =
  | { kind: "loading" }
  | SetupDashboardState
  | ReadyDashboardState
  | ErrorDashboardState

type SetupDashboardState = {
  kind: "setup"
  profile: ChurchProfile
  message?: string | null
}

type ReadyDashboardState = {
  kind: "ready"
  profile: ChurchProfile
  role: ChurchRole
  churchId: string
  userId: string
  logoUrl?: string
}

type BrowserClient = ReturnType<typeof createClient>

function hasChurchDetails(profile: ChurchProfile) {
  return Boolean(
    profile.churchName.trim() &&
      profile.churchAddress.trim() &&
      profile.superAdminUsername.trim(),
  )
}

/**
 * Uploads the logo kept in this browser at email sign-up, if there is one.
 * Returns the stored path, or null when there's no logo or the upload fails
 * (the logo is optional for email sign-ups, so this never throws).
 */
async function attachPendingLogo(
  supabase: BrowserClient,
  churchId: string,
  email: string,
) {
  if (!email) return null

  const logo = await getPendingLogo(email)

  if (!logo) return null

  try {
    const logoPath = await uploadChurchLogo(supabase, churchId, logo)

    await clearPendingLogo(email)

    return logoPath
  } catch {
    // Keep the logo so the next visit can try again.
    return null
  }
}

type ErrorDashboardState = {
  kind: "error"
  message: string
}

function readString(value: unknown) {
  return typeof value === "string" ? value : ""
}

function profileFromMetadata(metadata: Record<string, unknown>, email: string) {
  const pending = metadata.pending_church_profile

  const details =
    pending && typeof pending === "object"
      ? pending as Record<string, unknown>
      : {}

  return {
    churchName: readString(details.church_name),

    churchAddress: readString(details.church_address),

    churchEmail: readString(details.church_email) || email,

    superAdminUsername:
      readString(details.super_admin_username) ||
      readString(metadata.user_name) ||
      readString(metadata.preferred_username) ||
      email.split("@")[0],
  }
}

export default function ChurchDashboard() {
  const [state, setState] = useState<DashboardState>({ kind: "loading" })

  const [signOutError, setSignOutError] = useState<string | null>(null)

  useEffect(() => {
    let active = true

    async function loadDashboard() {
      try {
        const supabase = createClient()
        const inviteToken = new URLSearchParams(window.location.search).get(
          "invite",
        )

        const {
          data: { user },

          error: userError,
        } = await supabase.auth.getUser()

        // No session at all is "signed out", not an error: send them to sign in.
        if (userError && userError.name !== "AuthSessionMissingError") {
          throw userError
        }

        if (!user) {
          const inviteQuery = inviteToken
            ? `?${new URLSearchParams({ invite: inviteToken }).toString()}`
            : ""
          window.location.replace(`/auth${inviteQuery}`)

          return
        }

        let acceptedInvite = false
        if (inviteToken) {
          const { data: acceptedChurchId, error: inviteError } =
            await supabase.rpc("accept_church_invite", {
              p_token_hash: await hashChurchInviteToken(inviteToken),
            })

          if (inviteError) {
            throw inviteError
          }

          if (typeof acceptedChurchId !== "string") {
            throw new Error("Supabase did not confirm the church invitation.")
          }

          acceptedInvite = true
          window.history.replaceState(window.history.state, "", "/dashboard")
        }

        const email = user.email ?? ""

        // Email sign-ups enter every church detail (and the logo) on the
        // registration form, so after verifying they go straight to the
        // dashboard. Google, Apple and Microsoft sign-ups use the setup form.
        const isEmailSignup = user.app_metadata?.provider === "email"

        const pendingProfile = profileFromMetadata(user.user_metadata, email)

        async function fetchMembership() {
          const { data, error } = await supabase

            .from("church_members")

            .select("church_id, username, role")

            .eq("user_id", user!.id)

            .maybeSingle()

          if (error) {
            throw error
          }

          return data
        }

        let membership = await fetchMembership()

        let setupMessage: string | null = null

        if (!membership && acceptedInvite) {
          throw new Error(
            "The invitation was accepted, but your church membership could not be loaded.",
          )
        }

        if (
          !membership &&
          !acceptedInvite &&
          isEmailSignup &&
          hasChurchDetails(pendingProfile)
        ) {
          try {
            const churchId = await createChurch(supabase, pendingProfile)

            await attachPendingLogo(supabase, churchId, email)

            membership = await fetchMembership()
          } catch (error) {
            setupMessage = getErrorMessage(
              error,
              "We couldn’t finish setting up your church automatically. Check the details below and try again.",
            )
          }
        }

        if (!membership) {
          if (active) {
            setState({
              kind: "setup",

              profile: pendingProfile,

              message: setupMessage,
            })
          }

          return
        }

        if (!isChurchRole(membership.role)) {
          throw new Error("Your church membership has an invalid role.")
        }

        const { data: church, error: churchError } = await supabase

          .from("churches")

          .select("id, name, address, email, logo_path, onboarding_complete")

          .eq("id", membership.church_id)

          .single()

        if (churchError) {
          throw churchError
        }

        // A logo kept in this browser but not uploaded yet (for example when
        // the email was verified on another device first).
        if (isEmailSignup && !acceptedInvite && !church.logo_path) {
          const logoPath = await attachPendingLogo(supabase, church.id, email)

          if (logoPath) {
            church.logo_path = logoPath

            church.onboarding_complete = true
          }
        }

        const profile = {
          churchName: church.name,

          churchAddress: church.address,

          churchEmail: church.email,

          superAdminUsername: membership.username,
        }

        const hasLogo = Boolean(church.onboarding_complete && church.logo_path)

        // The logo is required for Google/Apple/Microsoft sign-ups (it's
        // collected on the setup form) and optional for email sign-ups.
        if (!hasLogo && !isEmailSignup && !acceptedInvite) {
          if (active) {
            setState({ kind: "setup", profile })
          }

          return
        }

        const logoUrl = church.logo_path
          ? supabase.storage.from("church-logos").getPublicUrl(church.logo_path)
              .data.publicUrl
          : undefined

        if (active) {
          setState({
            kind: "ready",
            profile,
            role: membership.role,
            churchId: membership.church_id,
            userId: user.id,
            logoUrl,
          })
        }
      } catch (error) {
        if (active) {
          setState({
            kind: "error",

            message: getErrorMessage(error, "We couldn’t load your dashboard."),
          })
        }
      }
    }

    void loadDashboard()

    return () => {
      active = false
    }
  }, [])

  async function handleSignOut() {
    setSignOutError(null)

    try {
      const { error } = await createClient().auth.signOut()

      if (error) {
        throw error
      }

      window.location.assign("/auth")
    } catch (error) {
      setSignOutError(getErrorMessage(error, "Unable to sign out."))
    }
  }

  if (state.kind === "loading") {
    return <DashboardLoading />
  }

  if (state.kind === "ready") {
    return (
      <DashboardPage
        account={{
          churchName: state.profile.churchName,
          username: state.profile.superAdminUsername,
          logoUrl: state.logoUrl,
        }}
        role={state.role}
        churchId={state.churchId}
        userId={state.userId}
        onSignOut={handleSignOut}
        signOutError={signOutError}
      />
    )
  }

  return (
    <main className={styles.dashboardPage}>
      <header className={styles.dashboardHeader}>
        <a className={styles.dashboardBrand} href="/">
          ChurchQuest
        </a>
        <button
          className={styles.dashboardSignOut}
          type="button"
          onClick={handleSignOut}
        >
          Sign out
        </button>
      </header>

      {signOutError && (
        <p className={styles.status} role="alert">
          {signOutError}
        </p>
      )}

      {state.kind === "setup" && (
        <ChurchSetupForm
          initialProfile={state.profile}
          initialStatus={state.message}
        />
      )}

      {state.kind === "error" && (
        <section className={styles.dashboardCard}>
          <h1>Dashboard unavailable</h1>
          <p role="alert">{state.message}</p>
        </section>
      )}
    </main>
  )
}
