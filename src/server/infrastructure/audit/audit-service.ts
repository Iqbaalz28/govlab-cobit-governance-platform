import type { DataClassification, Prisma, PrismaClient } from "@prisma/client";
import { getEnv } from "@/lib/config/env";
import {
  canonicalizeMetadata,
  computeAuditEntryHash,
  verifyAuditChainEntries,
  type AuditChainVerificationResult,
} from "@/server/infrastructure/audit/hash-chain";

export type DbClientOrTx = PrismaClient | Prisma.TransactionClient;

const GLOBAL_CHAIN_KEY = "global";

export interface RecordAuditEventInput {
  readonly actorId?: string | null;
  readonly actorRoleContext?: string | null;
  readonly action: string;
  readonly entityType: string;
  readonly entityId?: string | null;
  readonly orgUnitId?: string | null;
  readonly correlationId: string;
  readonly metadata?: Record<string, unknown>;
  readonly dataClassification?: DataClassification;
}

interface LockedHeadRow {
  chain_key: string;
  last_sequence: bigint;
  last_hash: string | null;
}

/**
 * Appends a tamper-evident hash-chained audit record inside the caller's transaction
 * (or opens an atomic transaction if called with PrismaClient directly).
 *
 * Concurrency safety: acquires FOR UPDATE row lock on audit_chain_heads('global')
 * so concurrent writes serialize cleanly without sequence collisions or forked hashes.
 */
export async function recordAuditEvent(
  db: DbClientOrTx,
  input: RecordAuditEventInput,
) {
  const executeInTx = async (tx: Prisma.TransactionClient) => {
    await tx.$executeRaw`
      INSERT INTO "audit_chain_heads" ("chain_key", "last_sequence", "last_hash", "updated_at")
      VALUES (${GLOBAL_CHAIN_KEY}, 0, NULL, NOW())
      ON CONFLICT ("chain_key") DO NOTHING
    `;

    const rows = await tx.$queryRaw<LockedHeadRow[]>`
      SELECT "chain_key", "last_sequence", "last_hash"
      FROM "audit_chain_heads"
      WHERE "chain_key" = ${GLOBAL_CHAIN_KEY}
      FOR UPDATE
    `;

    const head = rows[0];
    if (!head) {
      throw new Error("Failed to acquire audit chain head lock");
    }

    const nextSequence = BigInt(head.last_sequence) + BigInt(1);
    const prevHash = head.last_hash ?? null;
    const createdAt = new Date();
    const createdAtIso = createdAt.toISOString();
    const dataClassification =
      input.dataClassification ?? getEnv().DEFAULT_DATA_CLASSIFICATION;
    const sanitizedMetadata = canonicalizeMetadata(input.metadata ?? {}) as Prisma.InputJsonValue;

    const entryHash = computeAuditEntryHash({
      sequenceNo: nextSequence.toString(),
      prevHash,
      createdAtIso,
      actorId: input.actorId ?? null,
      actorRoleContext: input.actorRoleContext ?? null,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId ?? null,
      orgUnitId: input.orgUnitId ?? null,
      correlationId: input.correlationId,
      metadataJson: sanitizedMetadata,
      dataClassification,
    });

    const created = await tx.auditLog.create({
      data: {
        sequenceNo: nextSequence,
        actorId: input.actorId ?? null,
        actorRoleContext: input.actorRoleContext ?? null,
        action: input.action,
        entityType: input.entityType,
        entityId: input.entityId ?? null,
        orgUnitId: input.orgUnitId ?? null,
        correlationId: input.correlationId,
        metadataJson: sanitizedMetadata,
        prevHash,
        entryHash,
        dataClassification,
        createdAt,
      },
    });

    await tx.auditChainHead.update({
      where: { chainKey: GLOBAL_CHAIN_KEY },
      data: {
        lastSequence: nextSequence,
        lastHash: entryHash,
      },
    });

    return created;
  };

  if ("$transaction" in db && typeof db.$transaction === "function") {
    return (db as PrismaClient).$transaction((tx) => executeInTx(tx));
  }
  return executeInTx(db as Prisma.TransactionClient);
}

export async function verifyPersistedAuditChain(
  prisma: PrismaClient,
): Promise<AuditChainVerificationResult> {
  const records = await prisma.auditLog.findMany({
    orderBy: { sequenceNo: "asc" },
  });

  return verifyAuditChainEntries(
    records.map((r) => ({
      id: r.id,
      sequenceNo: r.sequenceNo.toString(),
      prevHash: r.prevHash,
      createdAtIso: r.createdAt.toISOString(),
      actorId: r.actorId,
      actorRoleContext: r.actorRoleContext,
      action: r.action,
      entityType: r.entityType,
      entityId: r.entityId,
      orgUnitId: r.orgUnitId,
      correlationId: r.correlationId,
      metadataJson: r.metadataJson,
      dataClassification: r.dataClassification,
      entryHash: r.entryHash,
    })),
  );
}
