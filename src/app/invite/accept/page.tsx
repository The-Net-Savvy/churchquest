import type { Metadata } from "next"

import { redirect } from "next/navigation"

import InviteAccept from "@/components/InviteAccept"

export const metadata: Metadata = {
  title: "Join your church | ChurchQuest",
}

export default async function InviteAcceptRoute({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>
}) {
  const { invite } = await searchParams

  if (typeof invite !== "string" || !/^[0-9a-f]{64}$/.test(invite)) {
    redirect("/auth")
  }

  return <InviteAccept inviteToken={invite} />
}
