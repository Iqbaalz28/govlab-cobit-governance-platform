"use client";

import { useParams } from "next/navigation";
import { AppShell } from "@/components/layouts/AppShell";
import { TicketDetailView } from "@/components/m3/TicketDetailView";

export default function IncidentDetailPage() {
  const params = useParams<{ id: string }>();
  const ticketId = params?.id ?? "";
  return (
    <AppShell
      title="Detail insiden TI"
      description="Alur kerja penanganan insiden, target SLA berbasis kalender layanan, lampiran bukti privat, dan riwayat status."
      requiredPermission="m3.ticket.read"
    >
      {(auth) => (
        <TicketDetailView auth={auth} kind="INCIDENT" ticketId={ticketId} />
      )}
    </AppShell>
  );
}
