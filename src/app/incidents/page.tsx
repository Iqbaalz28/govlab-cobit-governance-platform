"use client";

import { AppShell } from "@/components/layouts/AppShell";
import { TicketListView } from "@/components/m3/TicketListView";

export default function IncidentsPage() {
  return (
    <AppShell
      title="Manajemen insiden TI"
      description="Pelaporan, triage, penugasan Dispatcher, dan penyelesaian gangguan layanan TI laboratorium komputer."
      requiredPermission="m3.ticket.read"
    >
      {(auth) => <TicketListView auth={auth} kind="INCIDENT" />}
    </AppShell>
  );
}
