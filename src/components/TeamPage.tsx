"use client"

import { useEffect, useState, type FormEvent } from "react"

import { getErrorMessage } from "@/lib/error-message"

import {
  churchRoles,
  hasChurchPermission,
  isChurchRole,
  type ChurchRole,
} from "@/lib/permissions"

import { createClient } from "@/lib/supabase/client"

import styles from "./DashboardPage.module.css"

type TeamMember = {
  userId: string

  username: string

  role: ChurchRole
}

type ChurchInvite = {
  id: string

  email: string

  role: ChurchRole

  createdAt: string

  expiresAt: string
}

const roleLabels: Record<ChurchRole, string> = {
  super_admin: "Super Admin",

  admin: "Admin",

  finance: "Finance",

  follow_up: "Follow-up",
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null
}

export default function TeamPage({
  role,

  userId,
}: {
  role: ChurchRole

  userId: string
}) {
  const canManageMembers = hasChurchPermission(role, "members.manage")

  const canManageSuperAdmins = hasChurchPermission(
    role,

    "managing_super_admins",
  )

  const [members, setMembers] = useState<TeamMember[]>([])

  const [invites, setInvites] = useState<ChurchInvite[]>([])

  const [isLoading, setIsLoading] = useState(true)

  const [refreshVersion, setRefreshVersion] = useState(0)

  const [busyMemberId, setBusyMemberId] = useState<string | null>(null)

  const [busyInviteId, setBusyInviteId] = useState<string | null>(null)

  const [isInviteOpen, setIsInviteOpen] = useState(false)

  const [inviteEmail, setInviteEmail] = useState("")

  const [inviteRole, setInviteRole] = useState<ChurchRole>("admin")

  const [inviteLink, setInviteLink] = useState<string | null>(null)

  const [isCreatingInvite, setIsCreatingInvite] = useState(false)

  const [status, setStatus] = useState<{
    kind: "error" | "success"

    message: string
  } | null>(null)

  useEffect(() => {
    let active = true

    async function loadTeam() {
      setIsLoading(true)

      setStatus(null)

      try {
        if (!canManageMembers) {
          throw new Error("You do not have permission to manage this team.")
        }

        const supabase = createClient()

        const [memberResult, inviteResult] = await Promise.all([
          supabase

            .from("church_members")

            .select("user_id, username, role")

            .order("created_at", { ascending: true }),

          supabase

            .from("church_invites")

            .select("id, email, role, created_at, expires_at")

            .is("accepted_at", null)

            .is("revoked_at", null)

            .order("created_at", { ascending: false }),
        ])

        if (memberResult.error) throw memberResult.error

        if (inviteResult.error) throw inviteResult.error

        const memberRows: unknown[] = memberResult.data ?? []

        const inviteRows: unknown[] = inviteResult.data ?? []

        const nextMembers = memberRows.map((row) => {
          if (
            !isRecord(row) ||
            typeof row.user_id !== "string" ||
            typeof row.username !== "string"
          ) {
            throw new Error("A church member record is invalid.")
          }

          if (!isChurchRole(row.role)) {
            throw new Error("A church member has an invalid role.")
          }

          return {
            userId: row.user_id,

            username: row.username,

            role: row.role,
          }
        })

        const nextInvites = inviteRows.map((row) => {
          if (
            !isRecord(row) ||
            typeof row.id !== "string" ||
            typeof row.email !== "string" ||
            typeof row.created_at !== "string" ||
            typeof row.expires_at !== "string"
          ) {
            throw new Error("A church invite record is invalid.")
          }

          if (!isChurchRole(row.role)) {
            throw new Error("A church invite has an invalid role.")
          }

          return {
            id: row.id,

            email: row.email,

            role: row.role,

            createdAt: row.created_at,

            expiresAt: row.expires_at,
          }
        })

        if (active) {
          setMembers(nextMembers)

          setInvites(nextInvites)
        }
      } catch (error) {
        if (active) {
          setStatus({
            kind: "error",

            message: getErrorMessage(error, "Unable to load the team."),
          })
        }
      } finally {
        if (active) setIsLoading(false)
      }
    }

    void loadTeam()

    return () => {
      active = false
    }
  }, [canManageMembers, refreshVersion])

  function openInviteDialog() {
    setInviteEmail("")

    setInviteRole("admin")

    setInviteLink(null)

    setStatus(null)

    setIsInviteOpen(true)
  }

  async function handleCreateInvite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()

    setStatus(null)

    setIsCreatingInvite(true)

    try {
      if (inviteRole === "super_admin" && !canManageSuperAdmins) {
        throw new Error("Only a Super Admin can invite another Super Admin.")
      }

      const email = inviteEmail.trim()

      const response = await fetch("/api/invites", {
        method: "POST",

        headers: { "Content-Type": "application/json" },

        body: JSON.stringify({ email, role: inviteRole }),
      })

      const result: unknown = await response.json().catch(() => null)

      const details = isRecord(result) ? result : {}

      if (!response.ok || typeof details.link !== "string") {
        throw new Error(
          typeof details.error === "string"
            ? details.error
            : "Unable to create the invite.",
        )
      }

      setInviteLink(details.link)

      setStatus(
        details.emailed === true
          ? {
              kind: "success",

              message: `Invite sent to ${email}. They can join from the email straight away. You can also copy the link below.`,
            }
          : {
              kind: "error",

              message: `The invite was created, but the email couldn’t be sent${
                typeof details.emailError === "string"
                  ? ` (${details.emailError})`
                  : ""
              }. Copy the link below and send it yourself.`,
            },
      )

      setRefreshVersion((version) => version + 1)
    } catch (error) {
      setStatus({
        kind: "error",

        message: getErrorMessage(error, "Unable to create the invite."),
      })
    } finally {
      setIsCreatingInvite(false)
    }
  }

  async function handleCopyInviteLink() {
    if (!inviteLink) return

    try {
      await navigator.clipboard.writeText(inviteLink)

      setStatus({ kind: "success", message: "Invite link copied." })
    } catch (error) {
      setStatus({
        kind: "error",

        message: getErrorMessage(error, "Unable to copy the invite link."),
      })
    }
  }

  async function handleChangeRole(member: TeamMember, nextRole: ChurchRole) {
    setStatus(null)

    setBusyMemberId(member.userId)

    try {
      const { error } = await createClient().rpc("change_member_role", {
        p_user_id: member.userId,

        p_role: nextRole,
      })

      if (error) throw error

      setStatus({ kind: "success", message: "Member role updated." })

      setRefreshVersion((version) => version + 1)
    } catch (error) {
      setStatus({
        kind: "error",

        message: getErrorMessage(error, "Unable to change the member role."),
      })
    } finally {
      setBusyMemberId(null)
    }
  }

  async function handleRemoveMember(member: TeamMember) {
    if (!window.confirm(`Remove ${member.username} from this church?`)) return

    setStatus(null)

    setBusyMemberId(member.userId)

    try {
      const { error } = await createClient().rpc("remove_church_member", {
        p_user_id: member.userId,
      })

      if (error) throw error

      setStatus({ kind: "success", message: "Member removed." })

      setRefreshVersion((version) => version + 1)
    } catch (error) {
      setStatus({
        kind: "error",

        message: getErrorMessage(error, "Unable to remove the member."),
      })
    } finally {
      setBusyMemberId(null)
    }
  }

  async function handleRevokeInvite(invite: ChurchInvite) {
    if (!window.confirm(`Revoke the invite for ${invite.email}?`)) return

    setStatus(null)

    setBusyInviteId(invite.id)

    try {
      const { error } = await createClient().rpc("revoke_church_invite", {
        p_invite_id: invite.id,
      })

      if (error) throw error

      setStatus({ kind: "success", message: "Invite revoked." })

      setRefreshVersion((version) => version + 1)
    } catch (error) {
      setStatus({
        kind: "error",

        message: getErrorMessage(error, "Unable to revoke the invite."),
      })
    } finally {
      setBusyInviteId(null)
    }
  }

  if (!canManageMembers) {
    return (
      <section className={styles.comingSoon}>
        <h1>Team access unavailable</h1>
        <p>You do not have permission to manage church members.</p>
      </section>
    )
  }

  const superAdminCount = members.filter(
    (member) => member.role === "super_admin",
  ).length

  const availableRoles = canManageSuperAdmins
    ? churchRoles
    : churchRoles.filter((memberRole) => memberRole !== "super_admin")

  return (
    <section className={styles.teamPage}>
      <div className={styles.pageHeading}>
        <div>
          <p className={styles.eyebrow}>Ministry workspace</p>
          <h1>Team</h1>
          <p className={styles.subtitle}>
            Manage church members, their roles, and invitations.
          </p>
        </div>
        <button
          type="button"
          className={styles.primaryButton}
          onClick={openInviteDialog}
        >
          <span aria-hidden="true">+</span> Invite member
        </button>
      </div>

      {status && !isInviteOpen && (
        <p
          className={
            status.kind === "error" ? styles.teamError : styles.teamSuccess
          }
          role={status.kind === "error" ? "alert" : "status"}
        >
          {status.message}
        </p>
      )}

      <section className={styles.card}>
        <header className={styles.cardHeader}>
          <div>
            <h2>Church members</h2>
            <p>{members.length} members</p>
          </div>
        </header>
        {isLoading ? (
          <p className={styles.teamEmpty} role="status">
            Loading team members…
          </p>
        ) : members.length === 0 ? (
          <p className={styles.teamEmpty}>No members found.</p>
        ) : (
          <div className={styles.teamTableWrap}>
            <table className={styles.teamTable}>
              <thead>
                <tr>
                  <th scope="col">Member</th>
                  <th scope="col">Role</th>
                  <th scope="col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {members.map((member) => {
                  const isSelf = member.userId === userId

                  const isSuperAdmin = member.role === "super_admin"

                  const isLastSuperAdmin = isSuperAdmin && superAdminCount <= 1

                  const canManageMember =
                    !isSelf && (canManageSuperAdmins || !isSuperAdmin)

                  return (
                    <tr key={member.userId}>
                      <td>
                        <strong>{member.username}</strong>
                        {isSelf && <span className={styles.teamYou}>You</span>}
                      </td>
                      <td>
                        {canManageMember ? (
                          <select
                            className={styles.teamRoleSelect}
                            aria-label={`Role for ${member.username}`}
                            value={member.role}
                            disabled={
                              busyMemberId === member.userId || isLastSuperAdmin
                            }
                            onChange={(event) =>
                              void handleChangeRole(
                                member,

                                event.target.value as ChurchRole,
                              )
                            }
                          >
                            {availableRoles.map((option) => (
                              <option key={option} value={option}>
                                {roleLabels[option]}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span>{roleLabels[member.role]}</span>
                        )}
                      </td>
                      <td>
                        {canManageMember && !isLastSuperAdmin ? (
                          <button
                            type="button"
                            className={styles.teamDangerButton}
                            disabled={busyMemberId === member.userId}
                            onClick={() => void handleRemoveMember(member)}
                          >
                            Remove
                          </button>
                        ) : (
                          <span className={styles.teamMuted}>-</span>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className={styles.card}>
        <header className={styles.cardHeader}>
          <div>
            <h2>Pending invites</h2>
            <p>Invites expire seven days after they are created.</p>
          </div>
        </header>
        {isLoading ? (
          <p className={styles.teamEmpty} role="status">
            Loading invites…
          </p>
        ) : invites.length === 0 ? (
          <p className={styles.teamEmpty}>There are no pending invites.</p>
        ) : (
          <div className={styles.teamTableWrap}>
            <table className={styles.teamTable}>
              <thead>
                <tr>
                  <th scope="col">Email</th>
                  <th scope="col">Role</th>
                  <th scope="col">Expires</th>
                  <th scope="col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {invites.map((invite) => {
                  const canRevoke =
                    canManageSuperAdmins || invite.role !== "super_admin"

                  return (
                    <tr key={invite.id}>
                      <td>{invite.email}</td>
                      <td>{roleLabels[invite.role]}</td>
                      <td>{new Date(invite.expiresAt).toLocaleDateString()}</td>
                      <td>
                        {canRevoke ? (
                          <button
                            type="button"
                            className={styles.teamDangerButton}
                            disabled={busyInviteId === invite.id}
                            onClick={() => void handleRevokeInvite(invite)}
                          >
                            Revoke
                          </button>
                        ) : (
                          <span className={styles.teamMuted}>-</span>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {isInviteOpen && (
        <div className={styles.dialogBackdrop}>
          <section
            className={styles.inviteDialog}
            role="dialog"
            aria-modal="true"
            aria-labelledby="invite-dialog-title"
          >
            <header className={styles.inviteDialogHeader}>
              <div>
                <p className={styles.eyebrow}>Team</p>
                <h2 id="invite-dialog-title">Invite a member</h2>
              </div>
              <button
                type="button"
                className={styles.teamCloseButton}
                aria-label="Close invite dialog"
                onClick={() => setIsInviteOpen(false)}
              >
                ×
              </button>
            </header>

            <form
              className={styles.teamInviteForm}
              onSubmit={handleCreateInvite}
            >
              <label className={styles.teamField}>
                <span>Email address</span>
                <input
                  type="email"
                  value={inviteEmail}
                  onChange={(event) => setInviteEmail(event.target.value)}
                  maxLength={254}
                  autoComplete="email"
                  required
                />
              </label>
              <label className={styles.teamField}>
                <span>Role</span>
                <select
                  value={inviteRole}
                  onChange={(event) =>
                    setInviteRole(event.target.value as ChurchRole)
                  }
                >
                  {availableRoles.map((option) => (
                    <option key={option} value={option}>
                      {roleLabels[option]}
                    </option>
                  ))}
                </select>
              </label>

              {inviteLink && (
                <div className={styles.teamField}>
                  <span>Invite link</span>
                  <div className={styles.inviteLinkRow}>
                    <input type="url" value={inviteLink} readOnly />
                    <button
                      type="button"
                      className={styles.whiteButton}
                      onClick={() => void handleCopyInviteLink()}
                    >
                      Copy link
                    </button>
                  </div>
                  <small>The same link is in the invite email.</small>
                </div>
              )}

              {status && (
                <p
                  className={
                    status.kind === "error"
                      ? styles.teamError
                      : styles.teamSuccess
                  }
                  role={status.kind === "error" ? "alert" : "status"}
                >
                  {status.message}
                </p>
              )}

              <div className={styles.inviteDialogActions}>
                <button
                  type="button"
                  className={styles.whiteButton}
                  onClick={() => setIsInviteOpen(false)}
                >
                  Close
                </button>
                <button
                  type="submit"
                  className={styles.primaryButton}
                  disabled={isCreatingInvite}
                >
                  {isCreatingInvite ? "Sending…" : "Send invite"}
                </button>
              </div>
            </form>
          </section>
          <button
            type="button"
            className={styles.dialogDismiss}
            aria-label="Close invite dialog"
            onClick={() => setIsInviteOpen(false)}
          />
        </div>
      )}
    </section>
  )
}
