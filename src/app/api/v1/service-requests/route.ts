import {
  handleCreateTicket,
  handleListTickets,
} from "@/server/application/m3/ticket-route-helpers";

export async function GET(request: Request) {
  return handleListTickets(request, "SERVICE_REQUEST");
}

export async function POST(request: Request) {
  return handleCreateTicket(request, "SERVICE_REQUEST");
}
