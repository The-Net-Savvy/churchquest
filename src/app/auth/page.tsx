import type { Metadata } from "next"

import AuthPage from "@/components/AuthPage"

export const metadata: Metadata = {
  title: "Sign In | ChurchQuest",
}

export default async function AuthRoute({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>
}) {
  const params = await searchParams

  const inviteToken =
    typeof params.invite === "string" && params.invite.length > 0
      ? params.invite
      : null

  const inviteEmail =
    inviteToken && typeof params.email === "string" ? params.email : null

  return <AuthPage inviteToken={inviteToken} inviteEmail={inviteEmail} />
}
