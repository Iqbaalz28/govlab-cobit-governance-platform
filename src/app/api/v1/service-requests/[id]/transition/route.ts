import { handleTransitionTicket } from "@/server/application/m3/ticket-route-helpers";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  return handleTransitionTicket(request, id, "SERVICE_REQUEST");
}
