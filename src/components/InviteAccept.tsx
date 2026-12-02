"use client"

import { useEffect, useState, type FormEvent } from "react"

import { DashboardLoading } from "@/components/DashboardPage"

import { hashChurchInviteToken } from "@/lib/church-invite"

import { getErrorMessage } from "@/lib/error-message"

import { createClient } from "@/lib/supabase/client"

import styles from "./AuthPage.module.css"

type AcceptState =
  | { kind: "loading" }
  | { kind: "form"; email: string; needsPassword: boolean }
  | { kind: "error"; message: string }

const usernamePattern = "[A-Za-z0-9._\\-]{3,30}"

function suggestUsername(email: string) {
  const base = email.split("@")[0].replace(/[^A-Za-z0-9._-]/g, "")

  return base.length >= 3 ? base.slice(0, 30) : ""
}

function authPath(inviteToken: string) {
  return `/auth?${new URLSearchParams({ invite: inviteToken })}`
}

/**
 * Landing page for the invite email. Supabase has already confirmed the
 * email and put the session in the URL fragment; the member picks a
 * username (and a password if they're new) and joins the church.
 */
export default function InviteAccept({ inviteToken }: { inviteToken: string }) {
  const [state, setState] = useState<AcceptState>({ kind: "loading" })

  const [status, setStatus] = useState<string | null>(null)

  const [isSubmitting, setIsSubmitting] = useState(false)

  useEffect(() => {
    let active = true

    async function startSession() {
      try {
        const supabase = createClient()

        const fragment = new URLSearchParams(window.location.hash.slice(1))

        // Keep tokens out of the address bar and browser history.
        window.history.replaceState(
          window.history.state,
          "",
          `${window.location.pathname}${window.location.search}`,
        )

        const linkError =
          fragment.get("error_description") ?? fragment.get("error")

        if (linkError) {
          throw new Error(
            `${linkError.replace(/\+/g, " ")}. Ask your church admin to send a new invite.`,
          )
        }

        const accessToken = fragment.get("access_token")

        const refreshToken = fragment.get("refresh_token")

        if (accessToken && refreshToken) {
          const { error } = await supabase.auth.setSession({
            access_token: accessToken,

            refresh_token: refreshToken,
          })

          if (error) throw error
        }

        const {
          data: { user },
        } = await supabase.auth.getUser()

        if (!user) {
          window.location.replace(authPath(inviteToken))

          return
        }

        // "invite" and "signup" links are for brand-new logins without a
        // password yet; "magiclink" means they already have an account.
        const linkType = fragment.get("type")

        if (active) {
          setState({
            kind: "form",

            email: user.email ?? "",

            needsPassword: linkType === "invite" || linkType === "signup",
          })
        }
      } catch (error) {
        if (active) {
          setState({
            kind: "error",

            message: getErrorMessage(error, "This invite link didn’t work."),
          })
        }
      }
    }

    void startSession()

    return () => {
      active = false
    }
  }, [inviteToken])

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()

    if (state.kind !== "form") return

    setStatus(null)

    const formData = new FormData(event.currentTarget)

    const username = String(formData.get("username") ?? "").trim()

    const password = String(formData.get("password") ?? "")

    if (
      state.needsPassword &&
      password !== String(formData.get("confirmPassword") ?? "")
    ) {
      setStatus("Those passwords don’t match. Please try again.")

      return
    }

    setIsSubmitting(true)

    try {
      const supabase = createClient()

      if (state.needsPassword) {
        const { error } = await supabase.auth.updateUser({ password })

        if (error) throw error
      }

      const { error } = await supabase.rpc("accept_church_invite", {
        p_token_hash: await hashChurchInviteToken(inviteToken),

        p_username: username,
      })

      if (error && !/already a member/i.test(error.message)) throw error

      window.location.replace("/dashboard")
    } catch (error) {
      setStatus(getErrorMessage(error, "We couldn’t accept the invite."))

      setIsSubmitting(false)
    }
  }

  if (state.kind === "loading") {
    return <DashboardLoading />
  }

  return (
    <main className={styles.dashboardPage}>
      <header className={styles.dashboardHeader}>
        <a className={styles.dashboardBrand} href="/">
          ChurchQuest
        </a>
      </header>

      {state.kind === "error" ? (
        <section className={styles.dashboardCard}>
          <h1>Invite unavailable</h1>
          <p role="alert">{state.message}</p>
          <p>
            <a href={authPath(inviteToken)}>Sign in instead</a>
          </p>
        </section>
      ) : (
        <section className={styles.setupCard} aria-labelledby="invite-heading">
          <div className={styles.formIntro}>
            <h1 id="invite-heading">Join your church</h1>
            <p>
              You’re signed in as <strong>{state.email}</strong>.{" "}
              {state.needsPassword
                ? "Choose a username and password to finish."
                : "Choose a username to finish."}
            </p>
          </div>

          <form className={styles.form} onSubmit={handleSubmit}>
            <label className={styles.setupField}>
              <span>Username</span>
              <input
                name="username"
                defaultValue={suggestUsername(state.email)}
                pattern={usernamePattern}
                title="3–30 letters, numbers, dots, dashes or underscores"
                autoComplete="username"
                required
              />
            </label>

            {state.needsPassword && (
              <>
                <label className={styles.setupField}>
                  <span>Password</span>
                  <input
                    type="password"
                    name="password"
                    autoComplete="new-password"
                    minLength={8}
                    required
                  />
                </label>
                <label className={styles.setupField}>
                  <span>Confirm password</span>
                  <input
                    type="password"
                    name="confirmPassword"
                    autoComplete="new-password"
                    minLength={8}
                    required
                  />
                </label>
              </>
            )}

            {status && (
              <p className={styles.status} role="alert">
                {status}
              </p>
            )}

            <button
              className={styles.submitButton}
              type="submit"
              disabled={isSubmitting}
            >
              {isSubmitting ? "Please wait…" : "Join and go to dashboard"}
              <span aria-hidden="true">→</span>
            </button>
          </form>
        </section>
      )}
    </main>
  )
}
