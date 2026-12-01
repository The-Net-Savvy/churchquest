export const churchRoles = [
  "super_admin",

  "admin",

  "finance",

  "follow_up",
] as const

export type ChurchRole = typeof churchRoles[number]

const superAdminManagementPermissions = new Set([
  "managing_super_admins",

  "managing super_admins",

  "managing.super_admins",

  "members.manage_super_admins",

  "super_admins.manage",
])

export function isChurchRole(value: unknown): value is ChurchRole {
  return churchRoles.some((role) => role === value)
}

export function hasChurchPermission(
  role: ChurchRole,

  permission: string | null,
) {
  if (permission === null) return false

  if (role === "super_admin") return true

  if (role === "admin") {
    return !(
      permission === "giving.view_individual" ||
      permission === "giving.record" ||
      permission === "church.delete" ||
      superAdminManagementPermissions.has(permission)
    )
  }

  if (role === "finance") {
    return permission === "people.view" || permission.startsWith("giving.")
  }

  return role === "follow_up" && permission === "followup.work_own"
}
