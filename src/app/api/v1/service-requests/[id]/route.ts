import {
  handleGetTicketDetail,
  handleUpdateTicket,
} from "@/server/application/m3/ticket-route-helpers";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  return handleGetTicketDetail(id, "SERVICE_REQUEST");
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  return handleUpdateTicket(request, id, "SERVICE_REQUEST");
}
