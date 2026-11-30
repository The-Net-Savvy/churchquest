import type { Metadata } from "next"

import ChurchDashboard from "@/components/ChurchDashboard"

export const metadata: Metadata = {
  title: "Dashboard | ChurchQuest",
}

// ChurchDashboard checks the Supabase session and church onboarding, then
// renders the full dashboard (DashboardPage) once the church is set up.
export default function DashboardRoute() {
  return <ChurchDashboard />
}
