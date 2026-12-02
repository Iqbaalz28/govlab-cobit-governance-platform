import {
  handleGetTicketDetail,
  handleUpdateTicket,
} from "@/server/application/m3/ticket-route-helpers";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  return handleGetTicketDetail(id, "INCIDENT");
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  return handleUpdateTicket(request, id, "INCIDENT");
}
