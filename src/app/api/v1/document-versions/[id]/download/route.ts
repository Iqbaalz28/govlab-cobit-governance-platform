import { NextResponse } from "next/server";
import { getPrismaClient } from "@/lib/database/prisma";
import {
  generateCorrelationId,
  toErrorNextResponse,
} from "@/lib/errors/app-error";
import { extractClientIp } from "@/lib/http/response";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import { parseUuidParam } from "@/server/application/m4/risk-route-helpers";
import { downloadDocumentVersion } from "@/server/application/m6/policy-service";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const correlationId = generateCorrelationId();
  try {
    const { id } = await context.params;
    const versionId = parseUuidParam(id, "id");
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);

    const file = await downloadDocumentVersion(
      prisma,
      ctx,
      versionId,
      extractClientIp(request),
      correlationId,
    );

    return new NextResponse(new Uint8Array(file.buffer), {
      status: 200,
      headers: {
        "Content-Type": file.mimeType,
        "Content-Length": String(file.sizeBytes),
        "Content-Disposition": `attachment; filename="${file.originalFileName.replaceAll('"', "")}"`,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
        "X-Document-Code": file.docCode,
        "X-Document-Version": file.versionNumber,
        "X-Evidence-Sha256": file.sha256Checksum,
        "X-Correlation-Id": correlationId,
      },
    });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}
