import type {
  CriteriaSourceType,
  DataClassification,
  PriorityLevel,
  Prisma,
  PrismaClient,
  VerificationStatus,
} from "@prisma/client";
import { getEnv } from "@/lib/config/env";
import { AppError } from "@/lib/errors/app-error";
import {
  assertUnitScope,
  hasCrossUnitAccess,
  requirePermission,
} from "@/server/application/identity/authz-guard";
import type { AuthenticatedContext } from "@/server/application/identity/session-service";
import {
  assertAuditorReadOnlyOnM7,
  assertReferenceVerificationForOfficialUse,
  assertValidCriteriaProvenance,
  formatCriteriaCode,
  formatGoalCode,
  formatTraceCode,
} from "@/server/domain/m7/assessment-rules";
import { recordAuditEvent } from "@/server/infrastructure/audit/audit-service";

async function nextM7Sequence(
  tx: Prisma.TransactionClient,
  kind: "OG" | "TRC" | "CRT",
  now: Date,
): Promise<string> {
  const year = now.getUTCFullYear();
  const prefix = `${kind}-${year}`;
  await tx.ticketSequence.upsert({
    where: { prefix },
    update: {},
    create: { prefix, lastNumber: 0 },
  });
  const updated = await tx.ticketSequence.update({
    where: { prefix },
    data: { lastNumber: { increment: 1 } },
  });
  if (kind === "OG") return formatGoalCode(year, updated.lastNumber);
  if (kind === "TRC") return formatTraceCode(year, updated.lastNumber);
  return formatCriteriaCode(year, updated.lastNumber);
}

export async function listFrameworkObjectives(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  query: {
    readonly frameworkVersionId?: string;
    readonly domainCode?: string;
    readonly verificationStatus?: VerificationStatus;
  },
) {
  requirePermission(ctx, "f0.framework.read");
  return prisma.frameworkObjective.findMany({
    where: {
      ...(query.frameworkVersionId
        ? { frameworkVersionId: query.frameworkVersionId }
        : {}),
      ...(query.domainCode ? { domainCode: query.domainCode.trim().toUpperCase() } : {}),
      ...(query.verificationStatus
        ? { verificationStatus: query.verificationStatus }
        : {}),
    },
    orderBy: [{ domainCode: "asc" }, { objectiveCode: "asc" }],
    include: {
      frameworkVersion: {
        select: {
          id: true,
          name: true,
          versionLabel: true,
          isPrimary: true,
          isHistoricalComparator: true,
        },
      },
      practices: { orderBy: { practiceCode: "asc" } },
      _count: { select: { references: true, criteria: true } },
    },
  });
}

export async function createFrameworkObjective(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  input: {
    readonly frameworkVersionId: string;
    readonly domainCode: string;
    readonly objectiveCode: string;
    readonly objectiveName: string;
    readonly historicalComparatorCode?: string | null;
    readonly verificationStatus?: VerificationStatus;
    readonly sourceSection?: string | null;
  },
  correlationId: string,
) {
  assertAuditorReadOnlyOnM7(ctx.roleCodes);
  requirePermission(ctx, "f0.framework.manage");

  const fw = await prisma.frameworkVersion.findUnique({
    where: { id: input.frameworkVersionId },
  });
  if (!fw) {
    throw new AppError({
      statusCode: 404,
      code: "FRAMEWORK_VERSION_NOT_FOUND",
      message: "Versi framework tidak ditemukan.",
    });
  }

  // DEC-008 Gate: Promoting directly to VERIFIED requires sourceSection
  const status = input.verificationStatus ?? "UNVERIFIED";
  if (status === "VERIFIED" && !input.sourceSection?.trim()) {
    throw new AppError({
      statusCode: 422,
      code: "PROVENANCE_REQUIRED_FOR_VERIFIED",
      message:
        "Objective berstatus VERIFIED wajib mencantumkan lokasi bagian/halaman sumber resmi (sourceSection).",
    });
  }

  return prisma.$transaction(async (tx) => {
    const created = await tx.frameworkObjective.create({
      data: {
        frameworkVersionId: fw.id,
        domainCode: input.domainCode.trim().toUpperCase(),
        objectiveCode: input.objectiveCode.trim().toUpperCase(),
        objectiveName: input.objectiveName.trim(),
        historicalComparatorCode: input.historicalComparatorCode?.trim() || null,
        verificationStatus: status,
        sourceSection: input.sourceSection?.trim() || null,
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "FRAMEWORK_OBJECTIVE_CREATED",
      entityType: "framework_objective",
      entityId: created.id,
      correlationId,
      metadata: {
        frameworkVersion: `${fw.name} ${fw.versionLabel}`,
        objectiveCode: created.objectiveCode,
        verificationStatus: created.verificationStatus,
      },
    });

    return created;
  });
}

export async function listFrameworkPractices(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  query: {
    readonly frameworkObjectiveId?: string;
    readonly verificationStatus?: VerificationStatus;
  },
) {
  requirePermission(ctx, "f0.framework.read");
  return prisma.frameworkPractice.findMany({
    where: {
      ...(query.frameworkObjectiveId
        ? { frameworkObjectiveId: query.frameworkObjectiveId }
        : {}),
      ...(query.verificationStatus
        ? { verificationStatus: query.verificationStatus }
        : {}),
    },
    orderBy: [{ practiceCode: "asc" }],
    include: {
      frameworkObjective: {
        select: {
          id: true,
          domainCode: true,
          objectiveCode: true,
          objectiveName: true,
          frameworkVersion: { select: { id: true, name: true, versionLabel: true } },
        },
      },
    },
  });
}

export async function createFrameworkPractice(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  input: {
    readonly frameworkObjectiveId: string;
    readonly practiceCode: string;
    readonly practiceName: string;
    readonly verificationStatus?: VerificationStatus;
    readonly sourceSection?: string | null;
  },
  correlationId: string,
) {
  assertAuditorReadOnlyOnM7(ctx.roleCodes);
  requirePermission(ctx, "f0.framework.manage");

  const objective = await prisma.frameworkObjective.findUnique({
    where: { id: input.frameworkObjectiveId },
  });
  if (!objective) {
    throw new AppError({
      statusCode: 404,
      code: "FRAMEWORK_OBJECTIVE_NOT_FOUND",
      message: "Objective framework tidak ditemukan.",
    });
  }

  const status = input.verificationStatus ?? "UNVERIFIED";
  if (status === "VERIFIED" && !input.sourceSection?.trim()) {
    throw new AppError({
      statusCode: 422,
      code: "PROVENANCE_REQUIRED_FOR_VERIFIED",
      message:
        "Practice berstatus VERIFIED wajib mencantumkan referensi bagian sumber resmi.",
    });
  }

  return prisma.$transaction(async (tx) => {
    const created = await tx.frameworkPractice.create({
      data: {
        frameworkObjectiveId: objective.id,
        practiceCode: input.practiceCode.trim().toUpperCase(),
        practiceName: input.practiceName.trim(),
        verificationStatus: status,
        sourceSection: input.sourceSection?.trim() || null,
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "FRAMEWORK_PRACTICE_CREATED",
      entityType: "framework_practice",
      entityId: created.id,
      correlationId,
      metadata: {
        practiceCode: created.practiceCode,
        verificationStatus: created.verificationStatus,
      },
    });

    return created;
  });
}

export async function listOrganizationalGoals(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
) {
  requirePermission(ctx, "m7.criteria.read");
  return prisma.organizationalGoal.findMany({
    where: { organizationId: ctx.organizationId },
    orderBy: [{ goalCode: "asc" }],
    include: {
      orgUnit: { select: { id: true, code: true, name: true } },
      _count: { select: { governanceMappings: true } },
    },
  });
}

export async function createOrganizationalGoal(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  input: {
    readonly orgUnitId?: string | null;
    readonly title: string;
    readonly description?: string | null;
    readonly priority?: PriorityLevel;
    readonly dataClassification?: DataClassification;
  },
  correlationId: string,
) {
  assertAuditorReadOnlyOnM7(ctx.roleCodes);
  requirePermission(ctx, "m7.criteria.manage");

  if (input.orgUnitId) {
    assertUnitScope(ctx, input.orgUnitId);
  }

  const now = new Date();
  const dataClassification =
    input.dataClassification ?? getEnv().DEFAULT_DATA_CLASSIFICATION;

  return prisma.$transaction(async (tx) => {
    const goalCode = await nextM7Sequence(tx, "OG", now);
    const created = await tx.organizationalGoal.create({
      data: {
        organizationId: ctx.organizationId,
        orgUnitId: input.orgUnitId ?? null,
        goalCode,
        title: input.title.trim(),
        description: input.description?.trim() || null,
        priority: input.priority ?? "MEDIUM",
        dataClassification,
        createdById: ctx.userId,
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "ORGANIZATIONAL_GOAL_CREATED",
      entityType: "organizational_goal",
      entityId: created.id,
      orgUnitId: created.orgUnitId ?? undefined,
      correlationId,
      metadata: { goalCode: created.goalCode, title: created.title },
      dataClassification,
    });

    return created;
  });
}

export async function listGovernanceMappings(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  query: {
    readonly frameworkVersionId?: string;
    readonly moduleCode?: string;
  },
) {
  requirePermission(ctx, "m7.criteria.read");
  return prisma.governanceMapping.findMany({
    where: {
      organizationId: ctx.organizationId,
      ...(query.moduleCode
        ? { moduleCode: query.moduleCode.trim().toUpperCase() }
        : {}),
      ...(query.frameworkVersionId
        ? { frameworkReference: { frameworkVersionId: query.frameworkVersionId } }
        : {}),
    },
    orderBy: [{ traceCode: "asc" }],
    include: {
      orgGoal: { select: { id: true, goalCode: true, title: true } },
      frameworkReference: {
        select: {
          id: true,
          referenceCode: true,
          title: true,
          verificationStatus: true,
          frameworkVersion: {
            select: { id: true, name: true, versionLabel: true },
          },
        },
      },
    },
  });
}

export async function createGovernanceMapping(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  input: {
    readonly orgGoalId: string;
    readonly frameworkReferenceId: string;
    readonly moduleCode: string;
    readonly requirementCodes: string;
    readonly controlMechanism: string;
    readonly mappingStatus?: VerificationStatus;
    readonly dataClassification?: DataClassification;
  },
  correlationId: string,
) {
  assertAuditorReadOnlyOnM7(ctx.roleCodes);
  requirePermission(ctx, "m7.criteria.manage");

  const [goal, ref] = await Promise.all([
    prisma.organizationalGoal.findUnique({ where: { id: input.orgGoalId } }),
    prisma.frameworkReference.findUnique({
      where: { id: input.frameworkReferenceId },
    }),
  ]);

  if (!goal || goal.organizationId !== ctx.organizationId) {
    throw new AppError({
      statusCode: 404,
      code: "ORG_GOAL_NOT_FOUND",
      message: "Tujuan organisasi tidak ditemukan.",
    });
  }
  if (!ref) {
    throw new AppError({
      statusCode: 404,
      code: "FRAMEWORK_REFERENCE_NOT_FOUND",
      message: "Referensi framework tidak ditemukan.",
    });
  }

  // Never allow marking a mapping VERIFIED if its underlying reference is not VERIFIED!
  const mappingStatus = input.mappingStatus ?? "PROPOSED_MAPPING";
  if (mappingStatus === "VERIFIED" && ref.verificationStatus !== "VERIFIED") {
    throw new AppError({
      statusCode: 422,
      code: "MAPPING_CANNOT_EXCEED_REFERENCE_VERIFICATION",
      message:
        "Pemetaan tata kelola tidak dapat berstatus VERIFIED apabila referensi framework dasarnya belum berstatus VERIFIED (DEC-008).",
    });
  }

  const now = new Date();
  const dataClassification =
    input.dataClassification ?? getEnv().DEFAULT_DATA_CLASSIFICATION;

  return prisma.$transaction(async (tx) => {
    const traceCode = await nextM7Sequence(tx, "TRC", now);
    const created = await tx.governanceMapping.create({
      data: {
        organizationId: ctx.organizationId,
        traceCode,
        orgGoalId: goal.id,
        frameworkReferenceId: ref.id,
        moduleCode: input.moduleCode.trim().toUpperCase(),
        requirementCodes: input.requirementCodes.trim(),
        controlMechanism: input.controlMechanism.trim(),
        mappingStatus,
        dataClassification,
        createdById: ctx.userId,
        updatedById: ctx.userId,
      },
      include: {
        orgGoal: { select: { id: true, goalCode: true, title: true } },
        frameworkReference: {
          select: {
            id: true,
            referenceCode: true,
            title: true,
            verificationStatus: true,
          },
        },
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "MAPPING_UPDATED",
      entityType: "governance_mapping",
      entityId: created.id,
      correlationId,
      metadata: {
        traceCode: created.traceCode,
        moduleCode: created.moduleCode,
        mappingStatus: created.mappingStatus,
      },
      dataClassification,
    });

    return created;
  });
}

export async function updateGovernanceMapping(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  mappingId: string,
  input: {
    readonly moduleCode?: string;
    readonly requirementCodes?: string;
    readonly controlMechanism?: string;
    readonly mappingStatus?: VerificationStatus;
  },
  correlationId: string,
) {
  assertAuditorReadOnlyOnM7(ctx.roleCodes);
  requirePermission(ctx, "m7.criteria.manage");

  const existing = await prisma.governanceMapping.findUnique({
    where: { id: mappingId },
    include: {
      frameworkReference: { select: { id: true, verificationStatus: true } },
    },
  });
  if (!existing || existing.organizationId !== ctx.organizationId) {
    throw new AppError({
      statusCode: 404,
      code: "GOVERNANCE_MAPPING_NOT_FOUND",
      message: "Pemetaan tata kelola tidak ditemukan.",
    });
  }

  if (
    input.mappingStatus === "VERIFIED" &&
    existing.frameworkReference.verificationStatus !== "VERIFIED"
  ) {
    throw new AppError({
      statusCode: 422,
      code: "MAPPING_CANNOT_EXCEED_REFERENCE_VERIFICATION",
      message:
        "Pemetaan tata kelola tidak dapat diubah menjadi VERIFIED apabila referensi framework dasarnya belum VERIFIED (DEC-008).",
    });
  }

  return prisma.$transaction(async (tx) => {
    const updated = await tx.governanceMapping.update({
      where: { id: existing.id },
      data: {
        ...(input.moduleCode !== undefined
          ? { moduleCode: input.moduleCode.trim().toUpperCase() }
          : {}),
        ...(input.requirementCodes !== undefined
          ? { requirementCodes: input.requirementCodes.trim() }
          : {}),
        ...(input.controlMechanism !== undefined
          ? { controlMechanism: input.controlMechanism.trim() }
          : {}),
        ...(input.mappingStatus !== undefined
          ? { mappingStatus: input.mappingStatus }
          : {}),
        updatedById: ctx.userId,
      },
      include: {
        orgGoal: { select: { id: true, goalCode: true, title: true } },
        frameworkReference: {
          select: {
            id: true,
            referenceCode: true,
            title: true,
            verificationStatus: true,
          },
        },
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "MAPPING_UPDATED",
      entityType: "governance_mapping",
      entityId: updated.id,
      correlationId,
      metadata: {
        traceCode: updated.traceCode,
        moduleCode: updated.moduleCode,
        mappingStatus: updated.mappingStatus,
      },
      dataClassification: updated.dataClassification,
    });

    return updated;
  });
}

export async function listAssessmentCriteria(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  query: {
    readonly sourceType?: CriteriaSourceType;
    readonly frameworkVersionId?: string;
    readonly verificationStatus?: VerificationStatus;
    readonly activeOnly?: boolean;
    readonly search?: string;
  },
) {
  requirePermission(ctx, "m7.criteria.read");
  const authorizedUnits = new Set<string>();
  for (const r of ctx.roles) {
    if (r.unitId) authorizedUnits.add(r.unitId);
  }
  if (ctx.defaultUnitId) authorizedUnits.add(ctx.defaultUnitId);

  const where: Prisma.AssessmentCriterionWhereInput = {
    organizationId: ctx.organizationId,
    ...(query.sourceType ? { sourceType: query.sourceType } : {}),
    ...(query.frameworkVersionId
      ? { frameworkVersionId: query.frameworkVersionId }
      : {}),
    ...(query.verificationStatus
      ? { verificationStatus: query.verificationStatus }
      : {}),
    ...(query.activeOnly ? { isActive: true } : {}),
    ...(query.search?.trim()
      ? {
          OR: [
            { criteriaCode: { contains: query.search.trim(), mode: "insensitive" } },
            { title: { contains: query.search.trim(), mode: "insensitive" } },
            { description: { contains: query.search.trim(), mode: "insensitive" } },
          ],
        }
      : {}),
    ...(!hasCrossUnitAccess(ctx)
      ? {
          OR: [
            { orgUnitId: null },
            { orgUnitId: { in: Array.from(authorizedUnits) } },
          ],
        }
      : {}),
  };

  return prisma.assessmentCriterion.findMany({
    where,
    orderBy: [{ criteriaCode: "asc" }],
    include: {
      orgUnit: { select: { id: true, code: true, name: true } },
      owner: { select: { id: true, fullName: true } },
      frameworkVersion: {
        select: {
          id: true,
          name: true,
          versionLabel: true,
          isHistoricalComparator: true,
        },
      },
      frameworkObjective: {
        select: {
          id: true,
          domainCode: true,
          objectiveCode: true,
          objectiveName: true,
          verificationStatus: true,
        },
      },
      frameworkReference: {
        select: {
          id: true,
          referenceCode: true,
          title: true,
          verificationStatus: true,
          officialSourceUrl: true,
          pageOrSection: true,
        },
      },
    },
  });
}

export async function createAssessmentCriterion(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  input: {
    readonly orgUnitId?: string | null;
    readonly title: string;
    readonly description: string;
    readonly sourceType: CriteriaSourceType;
    readonly frameworkVersionId?: string | null;
    readonly frameworkObjectiveId?: string | null;
    readonly frameworkReferenceId?: string | null;
    readonly sourceVersion?: string | null;
    readonly referenceLocation?: string | null;
    readonly verificationStatus?: VerificationStatus;
    readonly applicablePeriod?: string | null;
    readonly ownerId?: string;
    readonly dataClassification?: DataClassification;
  },
  correlationId: string,
) {
  assertAuditorReadOnlyOnM7(ctx.roleCodes);
  requirePermission(ctx, "m7.criteria.manage");

  if (input.orgUnitId) {
    assertUnitScope(ctx, input.orgUnitId);
  }

  let resolvedFrameworkVersionId = input.frameworkVersionId ?? null;
  let resolvedVerificationStatus: VerificationStatus =
    input.verificationStatus ?? "UNVERIFIED";

  if (input.frameworkReferenceId) {
    const ref = await prisma.frameworkReference.findUnique({
      where: { id: input.frameworkReferenceId },
    });
    if (!ref) {
      throw new AppError({
        statusCode: 404,
        code: "FRAMEWORK_REFERENCE_NOT_FOUND",
        message: "Referensi framework tidak ditemukan.",
      });
    }
    if (
      resolvedFrameworkVersionId &&
      resolvedFrameworkVersionId !== ref.frameworkVersionId
    ) {
      throw new AppError({
        statusCode: 422,
        code: "FRAMEWORK_VERSION_MISMATCH",
        message:
          "Versi framework kriteria tidak cocok dengan versi framework referensi yang dipilih.",
      });
    }
    resolvedFrameworkVersionId = ref.frameworkVersionId;
    assertReferenceVerificationForOfficialUse({
      sourceType: input.sourceType,
      referenceVerificationStatus: ref.verificationStatus,
    });
    if (!input.verificationStatus) {
      resolvedVerificationStatus = ref.verificationStatus;
    }
  }

  if (input.frameworkObjectiveId) {
    const obj = await prisma.frameworkObjective.findUnique({
      where: { id: input.frameworkObjectiveId },
    });
    if (!obj) {
      throw new AppError({
        statusCode: 404,
        code: "FRAMEWORK_OBJECTIVE_NOT_FOUND",
        message: "Objective framework tidak ditemukan.",
      });
    }
    if (
      resolvedFrameworkVersionId &&
      resolvedFrameworkVersionId !== obj.frameworkVersionId
    ) {
      throw new AppError({
        statusCode: 422,
        code: "FRAMEWORK_VERSION_MISMATCH",
        message:
          "Objective framework tidak cocok dengan versi framework kriteria.",
      });
    }
    resolvedFrameworkVersionId = obj.frameworkVersionId;
  }

  assertValidCriteriaProvenance({
    sourceType: input.sourceType,
    verificationStatus: resolvedVerificationStatus,
    frameworkVersionId: resolvedFrameworkVersionId,
    frameworkReferenceId: input.frameworkReferenceId,
    referenceLocation: input.referenceLocation,
  });

  const ownerId = input.ownerId ?? ctx.userId;
  const owner = await prisma.user.findUnique({
    where: { id: ownerId },
    select: { id: true, status: true },
  });
  if (!owner || owner.status !== "ACTIVE") {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_CRITERIA_OWNER",
      message: "Pemilik kriteria tidak valid atau nonaktif.",
    });
  }

  const now = new Date();
  const dataClassification =
    input.dataClassification ?? getEnv().DEFAULT_DATA_CLASSIFICATION;

  return prisma.$transaction(async (tx) => {
    const criteriaCode = await nextM7Sequence(tx, "CRT", now);
    const created = await tx.assessmentCriterion.create({
      data: {
        organizationId: ctx.organizationId,
        orgUnitId: input.orgUnitId ?? null,
        criteriaCode,
        title: input.title.trim(),
        description: input.description.trim(),
        sourceType: input.sourceType,
        frameworkVersionId: resolvedFrameworkVersionId,
        frameworkObjectiveId: input.frameworkObjectiveId ?? null,
        frameworkReferenceId: input.frameworkReferenceId ?? null,
        sourceVersion: input.sourceVersion?.trim() || null,
        referenceLocation: input.referenceLocation?.trim() || null,
        verificationStatus: resolvedVerificationStatus,
        applicablePeriod: input.applicablePeriod?.trim() || null,
        ownerId,
        isActive: true,
        dataClassification,
        createdById: ctx.userId,
      },
      include: {
        owner: { select: { id: true, fullName: true } },
        frameworkVersion: {
          select: { id: true, name: true, versionLabel: true },
        },
        frameworkReference: {
          select: {
            id: true,
            referenceCode: true,
            title: true,
            verificationStatus: true,
          },
        },
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "ASSESSMENT_CRITERION_CREATED",
      entityType: "assessment_criterion",
      entityId: created.id,
      orgUnitId: created.orgUnitId ?? undefined,
      correlationId,
      metadata: {
        criteriaCode: created.criteriaCode,
        sourceType: created.sourceType,
        verificationStatus: created.verificationStatus,
      },
      dataClassification,
    });

    return created;
  });
}

export async function updateAssessmentCriterion(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  criterionId: string,
  input: {
    readonly title?: string;
    readonly description?: string;
    readonly applicablePeriod?: string | null;
    readonly isActive?: boolean;
  },
  correlationId: string,
) {
  assertAuditorReadOnlyOnM7(ctx.roleCodes);
  requirePermission(ctx, "m7.criteria.manage");

  const existing = await prisma.assessmentCriterion.findUnique({
    where: { id: criterionId },
    include: {
      controlReviews: {
        where: { assessment: { status: "FINALIZED" } },
        select: { id: true },
        take: 1,
      },
    },
  });

  if (!existing || existing.organizationId !== ctx.organizationId) {
    throw new AppError({
      statusCode: 404,
      code: "CRITERION_NOT_FOUND",
      message: "Kriteria asesmen tidak ditemukan.",
    });
  }
  if (existing.orgUnitId) {
    assertUnitScope(ctx, existing.orgUnitId);
  }
  if (
    existing.controlReviews.length > 0 &&
    (input.title !== undefined || input.description !== undefined)
  ) {
    throw new AppError({
      statusCode: 409,
      code: "CRITERION_LOCKED_BY_FINALIZED_ASSESSMENT",
      message:
        "Judul dan deskripsi kriteria yang sudah digunakan pada asesmen FINALIZED tidak dapat diubah demi integritas histori.",
    });
  }

  return prisma.$transaction(async (tx) => {
    const updated = await tx.assessmentCriterion.update({
      where: { id: existing.id },
      data: {
        ...(input.title !== undefined ? { title: input.title.trim() } : {}),
        ...(input.description !== undefined
          ? { description: input.description.trim() }
          : {}),
        ...(input.applicablePeriod !== undefined
          ? { applicablePeriod: input.applicablePeriod?.trim() || null }
          : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "ASSESSMENT_CRITERION_UPDATED",
      entityType: "assessment_criterion",
      entityId: updated.id,
      orgUnitId: updated.orgUnitId ?? undefined,
      correlationId,
      metadata: { criteriaCode: updated.criteriaCode, isActive: updated.isActive },
      dataClassification: updated.dataClassification,
    });

    return updated;
  });
}
