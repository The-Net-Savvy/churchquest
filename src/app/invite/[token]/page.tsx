import { redirect } from "next/navigation"

export default async function InvitePage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>
}) {
  const { token } = await params

  const { email } = await searchParams

  const query = new URLSearchParams({ invite: token })

  if (typeof email === "string" && email) {
    query.set("email", email)
  }

  redirect(`/auth?${query}`)
}
