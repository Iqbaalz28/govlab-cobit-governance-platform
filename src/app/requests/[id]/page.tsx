"use client";

import { useParams } from "next/navigation";
import { AppShell } from "@/components/layouts/AppShell";
import { TicketDetailView } from "@/components/m3/TicketDetailView";

export default function ServiceRequestDetailPage() {
  const params = useParams<{ id: string }>();
  const ticketId = params?.id ?? "";
  return (
    <AppShell
      title="Detail permintaan layanan TI"
      description="Pemenuhan permintaan layanan, target SLA operasional, lampiran bukti privat, dan riwayat verifikasi penutupan."
      requiredPermission="m3.ticket.read"
    >
      {(auth) => (
        <TicketDetailView
          auth={auth}
          kind="SERVICE_REQUEST"
          ticketId={ticketId}
        />
      )}
    </AppShell>
  );
}
