"use client";

import { AppShell } from "@/components/layouts/AppShell";
import { TicketListView } from "@/components/m3/TicketListView";

export default function ServiceRequestsPage() {
  return (
    <AppShell
      title="Permintaan layanan TI"
      description="Pengajuan, penugasan, dan pemenuhan permintaan layanan standar laboratorium komputer (terpisah dari insiden gangguan)."
      requiredPermission="m3.ticket.read"
    >
      {(auth) => <TicketListView auth={auth} kind="SERVICE_REQUEST" />}
    </AppShell>
  );
}
