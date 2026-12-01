"use client"

import { useEffect, useMemo, useState, type FormEvent } from "react"

import { getErrorMessage } from "@/lib/error-message"

import {
  hasChurchPermission,
  isChurchRole,
  type ChurchRole,
} from "@/lib/permissions"

import { createClient } from "@/lib/supabase/client"

import styles from "./DashboardPage.module.css"

type FollowUpStatus = "new" | "contacted" | "in_progress" | "completed"

type StatusFilter = "all" | FollowUpStatus

type FollowUp = {
  id: string

  personName: string

  phone: string | null

  email: string | null

  source: string

  status: FollowUpStatus

  assignedTo: string | null

  dueDate: string | null

  createdAt: string
}

type ChurchMember = {
  userId: string

  username: string

  role: ChurchRole
}

type FollowUpNote = {
  id: string

  authorId: string

  note: string

  createdAt: string
}

const statuses: FollowUpStatus[] = [
  "new",

  "contacted",

  "in_progress",

  "completed",
]

const statusLabels: Record<FollowUpStatus, string> = {
  new: "New",

  contacted: "Contacted",

  in_progress: "In progress",

  completed: "Completed",
}

const statusFilters: StatusFilter[] = ["all", ...statuses]

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null
}

function isFollowUpStatus(value: unknown): value is FollowUpStatus {
  return typeof value === "string" && statuses.includes(value as FollowUpStatus)
}

function formatDate(value: string) {
  return new Date(`${value}T00:00:00`).toLocaleDateString(undefined, {
    month: "short",

    day: "numeric",

    year: "numeric",
  })
}

export default function FollowUpPage({
  role,

  userId,

  churchId,
}: {
  role: ChurchRole

  userId: string

  churchId: string
}) {
  const canManage = hasChurchPermission(role, "followup.manage")

  const [followUps, setFollowUps] = useState<FollowUp[]>([])

  const [members, setMembers] = useState<ChurchMember[]>([])

  const [notes, setNotes] = useState<FollowUpNote[]>([])

  const [selectedId, setSelectedId] = useState<string | null>(null)

  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all")

  const [isLoading, setIsLoading] = useState(true)

  const [refreshVersion, setRefreshVersion] = useState(0)

  const [isCreateOpen, setIsCreateOpen] = useState(false)

  const [isSaving, setIsSaving] = useState(false)

  const [noteDraft, setNoteDraft] = useState("")

  const [personName, setPersonName] = useState("")

  const [phone, setPhone] = useState("")

  const [email, setEmail] = useState("")

  const [source, setSource] = useState("manual")

  const [assignedTo, setAssignedTo] = useState("")

  const [dueDate, setDueDate] = useState("")

  const [message, setMessage] = useState<{
    kind: "error" | "success"

    text: string
  } | null>(null)

  useEffect(() => {
    let active = true

    async function loadFollowUps() {
      setIsLoading(true)

      setMessage(null)

      try {
        const supabase = createClient()

        const [followUpResult, memberResult] = await Promise.all([
          supabase

            .from("follow_ups")

            .select(
              "id, person_name, phone, email, source, status, assigned_to, due_date, created_at",
            )

            .order("due_date", { ascending: true, nullsFirst: false })

            .order("created_at", { ascending: false }),

          supabase

            .from("church_members")

            .select("user_id, username, role")

            .order("username", { ascending: true }),
        ])

        if (followUpResult.error) throw followUpResult.error

        if (memberResult.error) throw memberResult.error

        const nextFollowUps: FollowUp[] = (followUpResult.data ?? []).map(
          (row: unknown): FollowUp => {
            if (
              !isRecord(row) ||
              typeof row.id !== "string" ||
              typeof row.person_name !== "string" ||
              typeof row.source !== "string" ||
              typeof row.created_at !== "string" ||
              (row.phone !== null && typeof row.phone !== "string") ||
              (row.email !== null && typeof row.email !== "string") ||
              (row.assigned_to !== null &&
                typeof row.assigned_to !== "string") ||
              (row.due_date !== null && typeof row.due_date !== "string") ||
              !isFollowUpStatus(row.status)
            ) {
              throw new Error("A follow-up record is invalid.")
            }

            return {
              id: row.id,

              personName: row.person_name,

              phone: row.phone,

              email: row.email,

              source: row.source,

              status: row.status,

              assignedTo: row.assigned_to,

              dueDate: row.due_date,

              createdAt: row.created_at,
            }
          },
        )

        const nextMembers: ChurchMember[] = (memberResult.data ?? []).map(
          (row: unknown): ChurchMember => {
            if (
              !isRecord(row) ||
              typeof row.user_id !== "string" ||
              typeof row.username !== "string" ||
              !isChurchRole(row.role)
            ) {
              throw new Error("A church member record is invalid.")
            }

            return {
              userId: row.user_id,

              username: row.username,

              role: row.role,
            }
          },
        )

        if (active) {
          setFollowUps(nextFollowUps)

          setMembers(nextMembers)

          setSelectedId((current) =>
            current && nextFollowUps.some((item) => item.id === current)
              ? current
              : (nextFollowUps[0]?.id ?? null),
          )
        }
      } catch (error) {
        if (active) {
          setMessage({
            kind: "error",

            text: getErrorMessage(error, "Unable to load follow-up work."),
          })
        }
      } finally {
        if (active) setIsLoading(false)
      }
    }

    void loadFollowUps()

    return () => {
      active = false
    }
  }, [refreshVersion])

  const visibleFollowUps = useMemo(
    () =>
      statusFilter === "all"
        ? followUps
        : followUps.filter((followUp) => followUp.status === statusFilter),

    [followUps, statusFilter],
  )

  const selectedFollowUp =
    followUps.find((followUp) => followUp.id === selectedId) ?? null

  useEffect(() => {
    if (
      selectedId &&
      !visibleFollowUps.some((followUp) => followUp.id === selectedId)
    ) {
      setSelectedId(visibleFollowUps[0]?.id ?? null)
    } else if (!selectedId && visibleFollowUps.length > 0) {
      setSelectedId(visibleFollowUps[0].id)
    }
  }, [selectedId, visibleFollowUps])

  useEffect(() => {
    let active = true

    async function loadNotes() {
      if (!selectedFollowUp) {
        setNotes([])

        return
      }

      try {
        const { data, error } = await createClient()

          .from("follow_up_notes")

          .select("id, author_id, note, created_at")

          .eq("follow_up_id", selectedFollowUp.id)

          .order("created_at", { ascending: false })

        if (error) throw error

        const nextNotes = (data ?? []).map((row: unknown): FollowUpNote => {
          if (
            !isRecord(row) ||
            typeof row.id !== "string" ||
            typeof row.author_id !== "string" ||
            typeof row.note !== "string" ||
            typeof row.created_at !== "string"
          ) {
            throw new Error("A follow-up note record is invalid.")
          }

          return {
            id: row.id,

            authorId: row.author_id,

            note: row.note,

            createdAt: row.created_at,
          }
        })

        if (active) setNotes(nextNotes)
      } catch (error) {
        if (active) {
          setMessage({
            kind: "error",

            text: getErrorMessage(error, "Unable to load follow-up notes."),
          })
        }
      }
    }

    void loadNotes()

    return () => {
      active = false
    }
  }, [refreshVersion, selectedFollowUp?.id])

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()

    setMessage(null)

    setIsSaving(true)

    try {
      const { error } = await createClient().rpc("create_follow_up", {
        p_person_name: personName.trim(),

        p_phone: phone.trim() || null,

        p_email: email.trim() || null,

        p_source: source.trim() || "manual",

        p_assigned_to: assignedTo || null,

        p_due_date: dueDate || null,
      })

      if (error) throw error

      setPersonName("")

      setPhone("")

      setEmail("")

      setSource("manual")

      setAssignedTo("")

      setDueDate("")

      setIsCreateOpen(false)

      setMessage({ kind: "success", text: "Follow-up added." })

      setRefreshVersion((version) => version + 1)
    } catch (error) {
      setMessage({
        kind: "error",

        text: getErrorMessage(error, "Unable to add this follow-up."),
      })
    } finally {
      setIsSaving(false)
    }
  }

  async function handleStatusChange(status: FollowUpStatus) {
    if (!selectedFollowUp || status === selectedFollowUp.status) return

    setMessage(null)

    setIsSaving(true)

    try {
      const { data, error } = await createClient()

        .from("follow_ups")

        .update({ status })

        .eq("id", selectedFollowUp.id)

        .select("id")

        .maybeSingle()

      if (error) throw error

      if (!data) {
        throw new Error("You can only update follow-ups assigned to you.")
      }

      setMessage({ kind: "success", text: "Follow-up status updated." })

      setRefreshVersion((version) => version + 1)
    } catch (error) {
      setMessage({
        kind: "error",

        text: getErrorMessage(error, "Unable to update follow-up status."),
      })
    } finally {
      setIsSaving(false)
    }
  }

  async function handleAssignmentChange(nextAssignee: string) {
    if (!selectedFollowUp || !canManage) return

    setMessage(null)

    setIsSaving(true)

    try {
      const { error } = await createClient().rpc("assign_follow_up", {
        p_follow_up_id: selectedFollowUp.id,

        p_assigned_to: nextAssignee || null,
      })

      if (error) throw error

      setMessage({ kind: "success", text: "Follow-up assignment updated." })

      setRefreshVersion((version) => version + 1)
    } catch (error) {
      setMessage({
        kind: "error",

        text: getErrorMessage(error, "Unable to update the assignment."),
      })
    } finally {
      setIsSaving(false)
    }
  }

  async function handleAddNote(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()

    if (!selectedFollowUp || !noteDraft.trim()) return

    setMessage(null)

    setIsSaving(true)

    try {
      const { error } = await createClient()

        .from("follow_up_notes")

        .insert({
          church_id: churchId,

          follow_up_id: selectedFollowUp.id,

          note: noteDraft.trim(),
        })

      if (error) throw error

      setNoteDraft("")

      setMessage({ kind: "success", text: "Note added." })

      setRefreshVersion((version) => version + 1)
    } catch (error) {
      setMessage({
        kind: "error",

        text: getErrorMessage(error, "Unable to add this note."),
      })
    } finally {
      setIsSaving(false)
    }
  }

  const followUpWorkers = members.filter(
    (member) => member.role === "follow_up",
  )

  return (
    <section className={styles.teamPage}>
      <div className={styles.pageHeading}>
        <div>
          <p className={styles.eyebrow}>Ministry workspace</p>
          <h1>Follow-up</h1>
          <p className={styles.subtitle}>
            {canManage
              ? "Track care requests and coordinate your follow-up team."
              : "Work through the people assigned to you."}
          </p>
        </div>
        {canManage && (
          <button
            className={styles.primaryButton}
            type="button"
            onClick={() => {
              setMessage(null)

              setIsCreateOpen((open) => !open)
            }}
          >
            {isCreateOpen ? "Cancel" : "+ Add follow-up"}
          </button>
        )}
      </div>

      {message && (
        <p
          className={
            message.kind === "error" ? styles.teamError : styles.teamSuccess
          }
          role={message.kind === "error" ? "alert" : "status"}
        >
          {message.text}
        </p>
      )}

      {isCreateOpen && canManage && (
        <section className={`${styles.card} ${styles.followupCreate}`}>
          <header className={styles.cardHeader}>
            <div>
              <h2>Add a person to follow up</h2>
              <p>New records are created with the New status.</p>
            </div>
          </header>
          <form className={styles.followupForm} onSubmit={handleCreate}>
            <div className={styles.followupFields}>
              <label className={styles.followupField}>
                Name
                <input
                  autoComplete="name"
                  maxLength={200}
                  onChange={(event) => setPersonName(event.target.value)}
                  required
                  value={personName}
                />
              </label>
              <label className={styles.followupField}>
                Phone
                <input
                  autoComplete="tel"
                  maxLength={50}
                  onChange={(event) => setPhone(event.target.value)}
                  type="tel"
                  value={phone}
                />
              </label>
              <label className={styles.followupField}>
                Email
                <input
                  autoComplete="email"
                  maxLength={254}
                  onChange={(event) => setEmail(event.target.value)}
                  type="email"
                  value={email}
                />
              </label>
              <label className={styles.followupField}>
                Source
                <input
                  maxLength={100}
                  onChange={(event) => setSource(event.target.value)}
                  value={source}
                />
              </label>
              <label className={styles.followupField}>
                Assign to
                <select
                  onChange={(event) => setAssignedTo(event.target.value)}
                  value={assignedTo}
                >
                  <option value="">Unassigned</option>
                  {followUpWorkers.map((member) => (
                    <option key={member.userId} value={member.userId}>
                      {member.username}
                    </option>
                  ))}
                </select>
              </label>
              <label className={styles.followupField}>
                Due date
                <input
                  onChange={(event) => setDueDate(event.target.value)}
                  type="date"
                  value={dueDate}
                />
              </label>
            </div>
            <div className={styles.followupFormActions}>
              <button
                className={styles.primaryButton}
                disabled={isSaving}
                type="submit"
              >
                {isSaving ? "Adding…" : "Add follow-up"}
              </button>
            </div>
          </form>
        </section>
      )}

      <div className={styles.followupTabs} role="tablist" aria-label="Status">
        {statusFilters.map((status) => {
          const count =
            status === "all"
              ? followUps.length
              : followUps.filter((item) => item.status === status).length

          const label = status === "all" ? "All" : statusLabels[status]

          return (
            <button
              key={status}
              aria-selected={statusFilter === status}
              className={`${styles.followupTab} ${
                statusFilter === status ? styles.followupTabActive : ""
              }`}
              onClick={() => setStatusFilter(status)}
              role="tab"
              type="button"
            >
              {label} <span>{count}</span>
            </button>
          )
        })}
      </div>

      <div className={styles.followupLayout}>
        <section className={`${styles.card} ${styles.followupList}`}>
          <header className={styles.cardHeader}>
            <div>
              <h2>
                {statusFilter === "all"
                  ? "All follow-ups"
                  : statusLabels[statusFilter]}
              </h2>
              <p>
                {canManage
                  ? "People across your church."
                  : "Only records assigned to you are shown."}
              </p>
            </div>
          </header>
          {isLoading ? (
            <p className={styles.teamEmpty} role="status">
              Loading follow-up work…
            </p>
          ) : visibleFollowUps.length === 0 ? (
            <p className={styles.teamEmpty}>
              {followUps.length === 0
                ? "No follow-up records yet."
                : "No records in this status."}
            </p>
          ) : (
            <ul className={styles.followupListItems}>
              {visibleFollowUps.map((followUp) => {
                const assignee = members.find(
                  (member) => member.userId === followUp.assignedTo,
                )

                return (
                  <li key={followUp.id}>
                    <button
                      aria-current={
                        selectedId === followUp.id ? "true" : undefined
                      }
                      className={`${styles.followupListItem} ${
                        selectedId === followUp.id
                          ? styles.followupListItemActive
                          : ""
                      }`}
                      onClick={() => setSelectedId(followUp.id)}
                      type="button"
                    >
                      <span className={styles.followupListTop}>
                        <strong>{followUp.personName}</strong>
                        <span
                          className={`${styles.followupStatus} ${styles[`followupStatus_${followUp.status}`]}`}
                        >
                          {statusLabels[followUp.status]}
                        </span>
                      </span>
                      <span className={styles.followupListMeta}>
                        {followUp.dueDate
                          ? `Due ${formatDate(followUp.dueDate)}`
                          : "No due date"}
                        {canManage &&
                          ` · ${assignee?.username ?? "Unassigned"}`}
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </section>

        <section className={`${styles.card} ${styles.followupDetail}`}>
          {!selectedFollowUp ? (
            <div className={styles.followupNoSelection}>
              <h2>Select a follow-up</h2>
              <p>Choose a person from the list to view their details.</p>
            </div>
          ) : (
            <>
              <header className={styles.followupDetailHeader}>
                <div>
                  <p className={styles.eyebrow}>Follow-up details</p>
                  <h2>{selectedFollowUp.personName}</h2>
                  <p className={styles.subtitle}>
                    Source: {selectedFollowUp.source}
                  </p>
                </div>
                <label className={styles.followupField}>
                  Status
                  <select
                    disabled={isSaving}
                    onChange={(event) => {
                      if (isFollowUpStatus(event.target.value)) {
                        void handleStatusChange(event.target.value)
                      }
                    }}
                    value={selectedFollowUp.status}
                  >
                    {statuses.map((status) => (
                      <option key={status} value={status}>
                        {statusLabels[status]}
                      </option>
                    ))}
                  </select>
                </label>
              </header>

              <div className={styles.followupContactActions}>
                {selectedFollowUp.phone ? (
                  <a
                    className={styles.whiteButton}
                    href={`tel:${encodeURIComponent(selectedFollowUp.phone)}`}
                  >
                    Call {selectedFollowUp.phone}
                  </a>
                ) : (
                  <span className={styles.teamMuted}>No phone number</span>
                )}
                {selectedFollowUp.email ? (
                  <a
                    className={styles.whiteButton}
                    href={`mailto:${encodeURIComponent(selectedFollowUp.email)}`}
                  >
                    Email
                  </a>
                ) : (
                  <span className={styles.teamMuted}>No email address</span>
                )}
              </div>

              <dl className={styles.followupFacts}>
                <div>
                  <dt>Due date</dt>
                  <dd>
                    {selectedFollowUp.dueDate
                      ? formatDate(selectedFollowUp.dueDate)
                      : "Not set"}
                  </dd>
                </div>
                <div>
                  <dt>Assigned to</dt>
                  <dd>
                    {members.find(
                      (member) => member.userId === selectedFollowUp.assignedTo,
                    )?.username ?? "Unassigned"}
                  </dd>
                </div>
              </dl>

              {canManage && (
                <label className={styles.followupField}>
                  Assign to
                  <select
                    disabled={isSaving}
                    onChange={(event) =>
                      void handleAssignmentChange(event.target.value)
                    }
                    value={selectedFollowUp.assignedTo ?? ""}
                  >
                    <option value="">Unassigned</option>
                    {followUpWorkers.map((member) => (
                      <option key={member.userId} value={member.userId}>
                        {member.username}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              <div className={styles.followupNotes}>
                <div className={styles.followupNotesHeader}>
                  <h3>Notes</h3>
                  <span>{notes.length}</span>
                </div>
                <form
                  className={styles.followupNoteForm}
                  onSubmit={handleAddNote}
                >
                  <label className={styles.followupField}>
                    <span className={styles.srOnly}>Add a note</span>
                    <textarea
                      maxLength={4000}
                      onChange={(event) => setNoteDraft(event.target.value)}
                      placeholder="Record the conversation or next step…"
                      required
                      rows={3}
                      value={noteDraft}
                    />
                  </label>
                  <button
                    className={styles.primaryButton}
                    disabled={isSaving || !noteDraft.trim()}
                    type="submit"
                  >
                    Add note
                  </button>
                </form>
                {notes.length === 0 ? (
                  <p className={styles.teamEmpty}>No notes yet.</p>
                ) : (
                  <ol className={styles.followupNoteList}>
                    {notes.map((note) => {
                      const author = members.find(
                        (member) => member.userId === note.authorId,
                      )

                      return (
                        <li className={styles.followupNote} key={note.id}>
                          <div>
                            <strong>
                              {note.authorId === userId
                                ? "You"
                                : (author?.username ?? "Former member")}
                            </strong>
                            <time dateTime={note.createdAt}>
                              {new Date(note.createdAt).toLocaleString()}
                            </time>
                          </div>
                          <p>{note.note}</p>
                        </li>
                      )
                    })}
                  </ol>
                )}
              </div>
            </>
          )}
        </section>
      </div>
    </section>
  )
}
