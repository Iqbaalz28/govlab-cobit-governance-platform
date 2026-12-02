import crypto from "node:crypto";
import type {
  AssessmentGapStatus,
  AssessmentStatus,
  AssessmentTierMetadata,
  ControlReadinessStatus,
  DataClassification,
  EvidenceSufficiencyStatus,
  EvidenceVerificationOutcome,
  PriorityLevel,
  Prisma,
  PrismaClient,
} from "@prisma/client";
import { getEnv } from "@/lib/config/env";
import { AppError } from "@/lib/errors/app-error";
import {
  assertUnitScope,
  hasCrossUnitAccess,
  requirePermission,
} from "@/server/application/identity/authz-guard";
import type { AuthenticatedContext } from "@/server/application/identity/session-service";
import { canAccessEvidenceSensitivity } from "@/server/application/storage/evidence-service";
import { assertOptimisticVersion } from "@/server/domain/m2/asset-rules";
import {
  hasPrivilegedGovernanceOrAuditRead,
  isVersionVisibleToGeneralUser,
} from "@/server/domain/m6/policy-rules";
import {
  assertAssessmentMutable,
  assertAssessmentReadyForFinalization,
  assertAssessmentReadyForSubmission,
  assertAuditorReadOnlyOnM7,
  assertEvidenceVerificationDecision,
  assertFrameworkVersionConsistency,
  assertGovernanceAuthorityOnM7,
  assertNonOfficialIsacaGuard,
  assertReferenceVerificationForOfficialUse,
  assertValidAssessorEligibility,
  assertValidAssessmentPeriod,
  assertValidAssessmentTransition,
  assertValidControlReviewOutcome,
  assertValidGapInput,
  assertValidRecommendationInput,
  formatAssessmentCode,
  formatGapCode,
  formatRecommendationCode,
} from "@/server/domain/m7/assessment-rules";
import { recordAuditEvent } from "@/server/infrastructure/audit/audit-service";
import {
  createStorageAdapter,
  type StorageAdapter,
} from "@/server/infrastructure/storage/storage-adapter";

function getAuthorizedUnitIds(ctx: AuthenticatedContext): string[] {
  const units = new Set<string>();
  for (const r of ctx.roles) {
    if (r.unitId) units.add(r.unitId);
  }
  if (ctx.defaultUnitId) units.add(ctx.defaultUnitId);
  return Array.from(units);
}

function buildUnitFilter(ctx: AuthenticatedContext, requestedUnitId?: string) {
  if (requestedUnitId) {
    assertUnitScope(ctx, requestedUnitId);
    return requestedUnitId;
  }
  if (hasCrossUnitAccess(ctx)) {
    return undefined;
  }
  return { in: getAuthorizedUnitIds(ctx) };
}

function parseDateValue(raw: string, fieldName: string): Date {
  const parsed = new Date(raw.trim());
  if (Number.isNaN(parsed.getTime())) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_DATE",
      message: `Format tanggal pada ${fieldName} tidak valid.`,
      details: [{ field: fieldName, issue: "Tanggal ISO 8601 tidak valid" }],
    });
  }
  return parsed;
}

async function nextSequence(
  tx: Prisma.TransactionClient,
  kind: "ASM" | "GAP" | "REC",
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
  if (kind === "ASM") return formatAssessmentCode(year, updated.lastNumber);
  if (kind === "GAP") return formatGapCode(year, updated.lastNumber);
  return formatRecommendationCode(year, updated.lastNumber);
}

async function validateEligibleAssessor(
  prisma: PrismaClient,
  assessorId: string,
  orgUnitId: string,
  organizationId: string,
): Promise<void> {
  const user = await prisma.user.findUnique({
    where: { id: assessorId },
    include: {
      userRoles: {
        where: { revokedAt: null },
        include: {
          role: {
            include: {
              rolePermissions: {
                include: { permission: { select: { code: true } } },
              },
            },
          },
        },
      },
    },
  });

  if (!user || user.status !== "ACTIVE" || user.organizationId !== organizationId) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_ASSESSOR",
      message: "Assessor tidak ditemukan, nonaktif, atau di luar organisasi.",
    });
  }

  const perms = new Set<string>();
  let hasCrossUnit = false;
  const userUnitIds = new Set<string>();
  if (user.defaultUnitId) userUnitIds.add(user.defaultUnitId);

  for (const ur of user.userRoles) {
    if (ur.unitId) userUnitIds.add(ur.unitId);
    if (
      ur.role.code === "GOVERNANCE_MANAGER" ||
      ur.role.code === "INTERNAL_AUDITOR" ||
      ur.role.code === "SUPER_ADMIN"
    ) {
      hasCrossUnit = true;
    }
    for (const rp of ur.role.rolePermissions) {
      perms.add(rp.permission.code);
    }
  }

  assertValidAssessorEligibility(Array.from(perms));
  if (!hasCrossUnit && !userUnitIds.has(orgUnitId)) {
    throw new AppError({
      statusCode: 422,
      code: "ASSESSOR_OUT_OF_UNIT_SCOPE",
      message:
        "Assessor yang ditugaskan tidak memiliki kewenangan pada unit organisasi asesmen.",
    });
  }
}

export async function listAssessments(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  query: {
    readonly page?: number;
    readonly pageSize?: number;
    readonly search?: string;
    readonly status?: AssessmentStatus;
    readonly frameworkVersionId?: string;
    readonly orgUnitId?: string;
  },
) {
  requirePermission(ctx, "m7.assessments.read");
  const page = Math.max(1, query.page ?? 1);
  const pageSize = Math.min(100, Math.max(1, query.pageSize ?? 20));
  const unitFilter = buildUnitFilter(ctx, query.orgUnitId);

  const where: Prisma.AssessmentRecordWhereInput = {
    organizationId: ctx.organizationId,
    ...(unitFilter ? { orgUnitId: unitFilter } : {}),
    ...(query.status ? { status: query.status } : {}),
    ...(query.frameworkVersionId
      ? { frameworkVersionId: query.frameworkVersionId }
      : {}),
    ...(query.search?.trim()
      ? {
          OR: [
            { assessmentCode: { contains: query.search.trim(), mode: "insensitive" } },
            { title: { contains: query.search.trim(), mode: "insensitive" } },
            { scopeDescription: { contains: query.search.trim(), mode: "insensitive" } },
          ],
        }
      : {}),
  };

  const [total, items] = await Promise.all([
    prisma.assessmentRecord.count({ where }),
    prisma.assessmentRecord.findMany({
      where,
      skip: (page - 1) * pageSize,
      take: pageSize,
      orderBy: [{ updatedAt: "desc" }],
      include: {
        orgUnit: { select: { id: true, code: true, name: true } },
        frameworkVersion: {
          select: {
            id: true,
            name: true,
            versionLabel: true,
            isPrimary: true,
            isHistoricalComparator: true,
          },
        },
        coordinator: { select: { id: true, fullName: true } },
        assessor: { select: { id: true, fullName: true } },
        reviewer: { select: { id: true, fullName: true } },
        _count: {
          select: {
            controlReviews: true,
            gaps: true,
            recommendations: true,
          },
        },
      },
    }),
  ]);

  return {
    items,
    pagination: {
      page,
      pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    },
  };
}

export async function createAssessment(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  input: {
    readonly orgUnitId?: string;
    readonly frameworkVersionId: string;
    readonly title: string;
    readonly purpose: string;
    readonly reviewType?: string;
    readonly assessmentTierMetadata?: AssessmentTierMetadata;
    readonly methodVersion?: string;
    readonly isOfficialIsacaAssessment?: boolean;
    readonly scopeDescription: string;
    readonly includedModules?: readonly string[];
    readonly periodStart: string;
    readonly periodEnd: string;
    readonly assessorId?: string;
    readonly limitationsNote?: string | null;
    readonly criterionIds?: readonly string[];
    readonly dataClassification?: DataClassification;
  },
  correlationId: string,
) {
  assertAuditorReadOnlyOnM7(ctx.roleCodes);
  assertGovernanceAuthorityOnM7(ctx.roleCodes);
  requirePermission(ctx, "m7.assessments.create");

  assertNonOfficialIsacaGuard({
    isOfficialIsacaAssessment: input.isOfficialIsacaAssessment,
    reviewType: input.reviewType,
  });

  const orgUnitId = input.orgUnitId ?? ctx.defaultUnitId;
  if (!orgUnitId) {
    throw new AppError({
      statusCode: 422,
      code: "MISSING_ORG_UNIT",
      message: "Unit organisasi asesmen wajib ditentukan.",
    });
  }
  assertUnitScope(ctx, orgUnitId);

  const [unit, fw] = await Promise.all([
    prisma.organizationalUnit.findUnique({ where: { id: orgUnitId } }),
    prisma.frameworkVersion.findUnique({ where: { id: input.frameworkVersionId } }),
  ]);
  if (!unit || unit.organizationId !== ctx.organizationId) {
    throw new AppError({
      statusCode: 404,
      code: "ORG_UNIT_NOT_FOUND",
      message: "Unit organisasi tidak ditemukan.",
    });
  }
  if (!fw) {
    throw new AppError({
      statusCode: 404,
      code: "FRAMEWORK_VERSION_NOT_FOUND",
      message: "Versi framework tidak ditemukan.",
    });
  }

  const periodStart = parseDateValue(input.periodStart, "periodStart");
  const periodEnd = parseDateValue(input.periodEnd, "periodEnd");
  assertValidAssessmentPeriod(periodStart, periodEnd);

  const assessorId = input.assessorId ?? ctx.userId;
  await validateEligibleAssessor(prisma, assessorId, unit.id, ctx.organizationId);

  // Pre-validate optional initial criteria
  const initialCriteriaIds = Array.from(new Set(input.criterionIds ?? []));
  const initialCriteria =
    initialCriteriaIds.length > 0
      ? await prisma.assessmentCriterion.findMany({
          where: {
            id: { in: initialCriteriaIds },
            organizationId: ctx.organizationId,
            isActive: true,
          },
          include: {
            frameworkReference: {
              select: { id: true, frameworkVersionId: true, verificationStatus: true },
            },
          },
        })
      : [];

  if (initialCriteria.length !== initialCriteriaIds.length) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_INITIAL_CRITERIA",
      message: "Satu atau lebih kriteria awal tidak ditemukan atau nonaktif.",
    });
  }

  for (const crit of initialCriteria) {
    if (crit.orgUnitId && crit.orgUnitId !== unit.id) {
      throw new AppError({
        statusCode: 422,
        code: "CRITERION_UNIT_MISMATCH",
        message: `Kriteria ${crit.criteriaCode} milik unit organisasi lain.`,
      });
    }
    assertFrameworkVersionConsistency(fw.id, crit.frameworkVersionId, crit.criteriaCode);
    if (crit.frameworkReference) {
      assertFrameworkVersionConsistency(
        fw.id,
        crit.frameworkReference.frameworkVersionId,
        crit.criteriaCode,
      );
      assertReferenceVerificationForOfficialUse({
        sourceType: crit.sourceType,
        referenceVerificationStatus: crit.frameworkReference.verificationStatus,
      });
    }
  }

  const now = new Date();
  const dataClassification =
    input.dataClassification ?? getEnv().DEFAULT_DATA_CLASSIFICATION;

  return prisma.$transaction(async (tx) => {
    const assessmentCode = await nextSequence(tx, "ASM", now);
    const created = await tx.assessmentRecord.create({
      data: {
        assessmentCode,
        organizationId: ctx.organizationId,
        orgUnitId: unit.id,
        frameworkVersionId: fw.id,
        title: input.title.trim(),
        purpose: input.purpose.trim(),
        reviewType:
          input.reviewType?.trim() || "STRUCTURED_CONTROL_EVIDENCE_REVIEW",
        assessmentTierMetadata:
          input.assessmentTierMetadata ?? "CONTROL_READINESS",
        methodVersion: input.methodVersion?.trim() || "GOVLAB-LOCAL-1.0",
        isOfficialIsacaAssessment: false,
        scopeDescription: input.scopeDescription.trim(),
        includedModules: Array.from(new Set(input.includedModules ?? ["F0", "M2", "M3", "M4", "M5", "M6"])),
        periodStart,
        periodEnd,
        coordinatorId: ctx.userId,
        assessorId,
        status: "PLANNED",
        limitationsNote: input.limitationsNote?.trim() || null,
        dataClassification,
        createdById: ctx.userId,
      },
      include: {
        orgUnit: { select: { id: true, code: true, name: true } },
        frameworkVersion: { select: { id: true, name: true, versionLabel: true } },
        assessor: { select: { id: true, fullName: true } },
      },
    });

    for (const crit of initialCriteria) {
      await tx.controlReview.create({
        data: {
          assessmentId: created.id,
          criterionId: crit.id,
          frameworkReferenceId: crit.frameworkReferenceId,
          isMandatory: true,
          dataClassification,
        },
      });
    }

    await tx.assessmentHistory.create({
      data: {
        assessmentId: created.id,
        actorId: ctx.userId,
        eventType: "ASSESSMENT_CREATED",
        toStatus: "PLANNED",
        comment: `Program asesmen ${created.assessmentCode} dibuat dengan ${initialCriteria.length} kriteria awal.`,
        metadataJson: {
          frameworkVersion: `${fw.name} ${fw.versionLabel}`,
          assessorId,
          initialCriteriaCount: initialCriteria.length,
        },
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "ASSESSMENT_CREATED",
      entityType: "assessment_record",
      entityId: created.id,
      orgUnitId: created.orgUnitId,
      correlationId,
      metadata: {
        assessmentCode: created.assessmentCode,
        frameworkVersionId: fw.id,
        reviewType: created.reviewType,
        isOfficialIsacaAssessment: false,
      },
      dataClassification,
    });

    return created;
  });
}

async function loadScopedAssessment(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  assessmentId: string,
) {
  const assessment = await prisma.assessmentRecord.findUnique({
    where: { id: assessmentId },
  });
  if (!assessment || assessment.organizationId !== ctx.organizationId) {
    throw new AppError({
      statusCode: 404,
      code: "ASSESSMENT_NOT_FOUND",
      message: "Asesmen tata kelola tidak ditemukan.",
    });
  }
  assertUnitScope(ctx, assessment.orgUnitId);
  return assessment;
}

export async function getAssessmentDetail(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  assessmentId: string,
) {
  requirePermission(ctx, "m7.assessments.read");
  const base = await loadScopedAssessment(prisma, ctx, assessmentId);

  return prisma.assessmentRecord.findUniqueOrThrow({
    where: { id: base.id },
    include: {
      orgUnit: { select: { id: true, code: true, name: true } },
      frameworkVersion: true,
      coordinator: { select: { id: true, fullName: true, email: true } },
      assessor: { select: { id: true, fullName: true, email: true } },
      reviewer: { select: { id: true, fullName: true, email: true } },
      finalizedBy: { select: { id: true, fullName: true, email: true } },
      controlReviews: {
        orderBy: [{ createdAt: "asc" }],
        include: {
          criterion: {
            include: {
              frameworkObjective: {
                select: {
                  id: true,
                  domainCode: true,
                  objectiveCode: true,
                  objectiveName: true,
                  verificationStatus: true,
                },
              },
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
          governanceMapping: {
            select: {
              id: true,
              traceCode: true,
              moduleCode: true,
              mappingStatus: true,
            },
          },
          reviewedBy: { select: { id: true, fullName: true } },
          evidenceItems: {
            orderBy: [{ linkedAt: "desc" }],
            include: {
              evidenceRecord: {
                select: {
                  id: true,
                  evidenceCode: true,
                  title: true,
                  sensitivityLevel: true,
                  dataClassification: true,
                },
              },
              linkedBy: { select: { id: true, fullName: true } },
              verifiedBy: { select: { id: true, fullName: true } },
            },
          },
        },
      },
      gaps: {
        orderBy: [{ createdAt: "asc" }],
        include: {
          criterion: { select: { id: true, criteriaCode: true, title: true } },
          identifiedBy: { select: { id: true, fullName: true } },
          recommendations: {
            orderBy: [{ createdAt: "asc" }],
            include: {
              owner: { select: { id: true, fullName: true } },
              createdBy: { select: { id: true, fullName: true } },
            },
          },
        },
      },
      recommendations: {
        orderBy: [{ createdAt: "asc" }],
        include: {
          gap: { select: { id: true, gapCode: true, gapCategory: true } },
          owner: { select: { id: true, fullName: true } },
          createdBy: { select: { id: true, fullName: true } },
        },
      },
      history: {
        orderBy: [{ createdAt: "asc" }],
        include: {
          actor: { select: { id: true, fullName: true } },
        },
      },
    },
  });
}

export async function updateAssessmentMetadata(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  assessmentId: string,
  input: {
    readonly version: number;
    readonly title?: string;
    readonly purpose?: string;
    readonly scopeDescription?: string;
    readonly includedModules?: readonly string[];
    readonly periodStart?: string;
    readonly periodEnd?: string;
    readonly assessorId?: string;
    readonly limitationsNote?: string | null;
  },
  correlationId: string,
) {
  assertAuditorReadOnlyOnM7(ctx.roleCodes);
  assertGovernanceAuthorityOnM7(ctx.roleCodes);
  requirePermission(ctx, "m7.assessments.update");

  const existing = await loadScopedAssessment(prisma, ctx, assessmentId);
  assertAssessmentMutable(existing.status);
  assertOptimisticVersion(existing.version, input.version, "asesmen");

  const nextStart = input.periodStart
    ? parseDateValue(input.periodStart, "periodStart")
    : existing.periodStart;
  const nextEnd = input.periodEnd
    ? parseDateValue(input.periodEnd, "periodEnd")
    : existing.periodEnd;
  assertValidAssessmentPeriod(nextStart, nextEnd);

  if (input.assessorId && input.assessorId !== existing.assessorId) {
    await validateEligibleAssessor(
      prisma,
      input.assessorId,
      existing.orgUnitId,
      existing.organizationId,
    );
  }

  return prisma.$transaction(async (tx) => {
    const updated = await tx.assessmentRecord.update({
      where: { id: existing.id },
      data: {
        ...(input.title !== undefined ? { title: input.title.trim() } : {}),
        ...(input.purpose !== undefined ? { purpose: input.purpose.trim() } : {}),
        ...(input.scopeDescription !== undefined
          ? { scopeDescription: input.scopeDescription.trim() }
          : {}),
        ...(input.includedModules !== undefined
          ? { includedModules: Array.from(new Set(input.includedModules)) }
          : {}),
        periodStart: nextStart,
        periodEnd: nextEnd,
        ...(input.assessorId !== undefined ? { assessorId: input.assessorId } : {}),
        ...(input.limitationsNote !== undefined
          ? { limitationsNote: input.limitationsNote?.trim() || null }
          : {}),
        version: { increment: 1 },
      },
    });

    await tx.assessmentHistory.create({
      data: {
        assessmentId: updated.id,
        actorId: ctx.userId,
        eventType:
          input.assessorId && input.assessorId !== existing.assessorId
            ? "ASSESSOR_REASSIGNED"
            : "ASSESSMENT_SCOPE_UPDATED",
        fromStatus: existing.status,
        toStatus: updated.status,
        comment: "Metadata atau ruang lingkup asesmen diperbarui.",
        metadataJson: { version: updated.version, assessorId: updated.assessorId },
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "ASSESSMENT_UPDATED",
      entityType: "assessment_record",
      entityId: updated.id,
      orgUnitId: updated.orgUnitId,
      correlationId,
      metadata: {
        assessmentCode: updated.assessmentCode,
        version: updated.version,
      },
      dataClassification: updated.dataClassification,
    });

    return updated;
  });
}

export async function addCriteriaToAssessmentScope(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  assessmentId: string,
  input: {
    readonly criterionId: string;
    readonly frameworkReferenceId?: string | null;
    readonly governanceMappingId?: string | null;
    readonly isMandatory?: boolean;
  },
  correlationId: string,
) {
  assertAuditorReadOnlyOnM7(ctx.roleCodes);
  assertGovernanceAuthorityOnM7(ctx.roleCodes);
  requirePermission(ctx, "m7.assessments.update");

  const assessment = await loadScopedAssessment(prisma, ctx, assessmentId);
  assertAssessmentMutable(assessment.status);

  const criterion = await prisma.assessmentCriterion.findUnique({
    where: { id: input.criterionId },
    include: {
      frameworkReference: {
        select: { id: true, frameworkVersionId: true, verificationStatus: true },
      },
    },
  });
  if (
    !criterion ||
    criterion.organizationId !== ctx.organizationId ||
    !criterion.isActive
  ) {
    throw new AppError({
      statusCode: 404,
      code: "CRITERION_NOT_FOUND",
      message: "Kriteria asesmen tidak ditemukan atau nonaktif.",
    });
  }
  if (criterion.orgUnitId && criterion.orgUnitId !== assessment.orgUnitId) {
    throw new AppError({
      statusCode: 422,
      code: "CRITERION_UNIT_MISMATCH",
      message: "Kriteria berada pada unit organisasi yang berbeda dengan asesmen.",
    });
  }
  assertFrameworkVersionConsistency(
    assessment.frameworkVersionId,
    criterion.frameworkVersionId,
    criterion.criteriaCode,
  );

  const resolvedRefId =
    input.frameworkReferenceId !== undefined
      ? input.frameworkReferenceId
      : criterion.frameworkReferenceId;

  if (resolvedRefId) {
    const ref = await prisma.frameworkReference.findUnique({
      where: { id: resolvedRefId },
    });
    if (!ref) {
      throw new AppError({
        statusCode: 404,
        code: "FRAMEWORK_REFERENCE_NOT_FOUND",
        message: "Referensi framework tidak ditemukan.",
      });
    }
    assertFrameworkVersionConsistency(
      assessment.frameworkVersionId,
      ref.frameworkVersionId,
      ref.referenceCode,
    );
    assertReferenceVerificationForOfficialUse({
      sourceType: criterion.sourceType,
      referenceVerificationStatus: ref.verificationStatus,
    });
  }

  if (input.governanceMappingId) {
    const mapping = await prisma.governanceMapping.findUnique({
      where: { id: input.governanceMappingId },
      include: { frameworkReference: { select: { frameworkVersionId: true } } },
    });
    if (!mapping || mapping.organizationId !== ctx.organizationId) {
      throw new AppError({
        statusCode: 404,
        code: "GOVERNANCE_MAPPING_NOT_FOUND",
        message: "Pemetaan tata kelola tidak ditemukan.",
      });
    }
    assertFrameworkVersionConsistency(
      assessment.frameworkVersionId,
      mapping.frameworkReference.frameworkVersionId,
      mapping.traceCode,
    );
  }

  const existingItem = await prisma.controlReview.findUnique({
    where: {
      assessmentId_criterionId: {
        assessmentId: assessment.id,
        criterionId: criterion.id,
      },
    },
  });
  if (existingItem) {
    throw new AppError({
      statusCode: 409,
      code: "DUPLICATE_ASSESSMENT_CRITERION",
      message: `Kriteria ${criterion.criteriaCode} sudah terdaftar pada ruang lingkup asesmen ini.`,
    });
  }

  return prisma.$transaction(async (tx) => {
    const review = await tx.controlReview.create({
      data: {
        assessmentId: assessment.id,
        criterionId: criterion.id,
        frameworkReferenceId: resolvedRefId,
        governanceMappingId: input.governanceMappingId ?? null,
        isMandatory: input.isMandatory ?? true,
        dataClassification: assessment.dataClassification,
      },
      include: {
        criterion: true,
        frameworkReference: true,
      },
    });

    await tx.assessmentHistory.create({
      data: {
        assessmentId: assessment.id,
        actorId: ctx.userId,
        eventType: "CRITERIA_ADDED_TO_SCOPE",
        fromStatus: assessment.status,
        toStatus: assessment.status,
        comment: `Kriteria ${criterion.criteriaCode} (${criterion.sourceType}) ditambahkan ke ruang lingkup.`,
        metadataJson: {
          criterionId: criterion.id,
          criteriaCode: criterion.criteriaCode,
          sourceType: criterion.sourceType,
          verificationStatus: criterion.verificationStatus,
        },
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "ASSESSMENT_CRITERION_ADDED",
      entityType: "control_review",
      entityId: review.id,
      orgUnitId: assessment.orgUnitId,
      correlationId,
      metadata: {
        assessmentCode: assessment.assessmentCode,
        criteriaCode: criterion.criteriaCode,
      },
      dataClassification: assessment.dataClassification,
    });

    return review;
  });
}

const EXPECTED_MODULE_BY_ENTITY: Readonly<Record<string, string>> = {
  evidence_record: "F0",
  asset: "M2",
  service: "M2",
  maintenance_record: "M2",
  incident: "M3",
  service_request: "M3",
  risk: "M4",
  risk_assessment: "M4",
  risk_treatment: "M4",
  change_request: "M5",
  policy: "M6",
  document_version: "M6",
  kpi_calculation: "M8",
  service_metric: "M8",
};

async function denyEvidenceAttachment(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  orgUnitId: string,
  sourceEntityType: string,
  sourceEntityId: string,
  reason: string,
  correlationId: string,
): Promise<never> {
  await recordAuditEvent(prisma, {
    actorId: ctx.userId,
    actorRoleContext: ctx.roleCodes.join(","),
    action: "ASSESSMENT_EVIDENCE_ATTACH_DENIED",
    entityType: sourceEntityType,
    entityId: sourceEntityId,
    orgUnitId,
    correlationId,
    metadata: { reason },
  });
  throw new AppError({
    statusCode: 403,
    code: "EVIDENCE_ACCESS_DENIED",
    message:
      "Anda tidak memiliki kewenangan akses terhadap objek sumber bukti tersebut (termasuk batasan sensitivitas atau status publikasi).",
  });
}

async function resolveOperationalEvidenceSource(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  orgUnitId: string,
  assessmentDataClassification: DataClassification,
  sourceModule: string,
  sourceEntityType: string,
  sourceEntityId: string,
  correlationId: string,
): Promise<{
  readonly referenceCode: string;
  readonly evidenceRecordId: string | null;
  readonly checksumSnapshot: string | null;
}> {
  const expectedModule = EXPECTED_MODULE_BY_ENTITY[sourceEntityType];
  if (!expectedModule) {
    throw new AppError({
      statusCode: 422,
      code: "UNSUPPORTED_EVIDENCE_SOURCE",
      message: `Sumber bukti ${sourceModule}/${sourceEntityType} tidak didukung.`,
    });
  }
  if (sourceModule.toUpperCase() !== expectedModule) {
    throw new AppError({
      statusCode: 422,
      code: "EVIDENCE_MODULE_MISMATCH",
      message: `Tipe entitas ${sourceEntityType} harus berasal dari modul ${expectedModule}, bukan ${sourceModule}.`,
    });
  }

  const now = new Date();
  switch (sourceEntityType) {
    case "evidence_record": {
      requirePermission(ctx, "f0.evidence.read");
      const ev = await prisma.evidenceRecord.findUnique({
        where: { id: sourceEntityId },
        include: { versions: { orderBy: { versionNo: "desc" }, take: 1 } },
      });
      if (!ev || ev.orgUnitId !== orgUnitId) {
        throw new AppError({
          statusCode: 404,
          code: "EVIDENCE_SOURCE_NOT_FOUND",
          message: "Bukti F0 tidak ditemukan dalam unit organisasi asesmen.",
        });
      }
      if (!canAccessEvidenceSensitivity(ctx, ev)) {
        await denyEvidenceAttachment(
          prisma,
          ctx,
          orgUnitId,
          sourceEntityType,
          sourceEntityId,
          `sensitivity_${ev.sensitivityLevel}`,
          correlationId,
        );
      }
      // Also enforce M6 Publication Gate if this F0 evidence backs a policy document version
      if (ev.entityType === "document_version") {
        const dv = await prisma.documentVersion.findUnique({
          where: { id: ev.entityId },
          include: {
            document: {
              include: { policy: { select: { status: true } } },
            },
          },
        });
        if (
          !dv ||
          dv.document.deletedAt !== null ||
          !isVersionVisibleToGeneralUser({
            policyStatus: dv.document.policy.status,
            documentStatus: dv.document.status,
            versionStatus: dv.status,
            sensitivityLevel: dv.document.sensitivityLevel,
            effectiveAt: dv.effectiveAt,
            expiresAt: dv.expiresAt,
            actorRoles: ctx.roleCodes,
            now,
          })
        ) {
          await denyEvidenceAttachment(
            prisma,
            ctx,
            orgUnitId,
            sourceEntityType,
            sourceEntityId,
            "m6_publication_gate",
            correlationId,
          );
        }
      }
      return {
        referenceCode: ev.evidenceCode,
        evidenceRecordId: ev.id,
        checksumSnapshot: ev.versions[0]?.sha256Checksum ?? null,
      };
    }
    case "asset": {
      requirePermission(ctx, "m2.assets.read");
      const a = await prisma.asset.findUnique({ where: { id: sourceEntityId } });
      if (!a || a.orgUnitId !== orgUnitId) {
        throw new AppError({
          statusCode: 404,
          code: "EVIDENCE_SOURCE_NOT_FOUND",
          message: "Aset M2 tidak ditemukan dalam unit organisasi asesmen.",
        });
      }
      return { referenceCode: a.assetTag, evidenceRecordId: null, checksumSnapshot: null };
    }
    case "service": {
      requirePermission(ctx, "m2.services.read");
      const s = await prisma.service.findUnique({ where: { id: sourceEntityId } });
      if (!s || s.orgUnitId !== orgUnitId) {
        throw new AppError({
          statusCode: 404,
          code: "EVIDENCE_SOURCE_NOT_FOUND",
          message: "Layanan M2 tidak ditemukan dalam unit organisasi asesmen.",
        });
      }
      return { referenceCode: s.code, evidenceRecordId: null, checksumSnapshot: null };
    }
    case "maintenance_record": {
      requirePermission(ctx, "m2.maintenance.read");
      const m = await prisma.maintenanceRecord.findUnique({
        where: { id: sourceEntityId },
        include: {
          evidence: {
            include: { versions: { orderBy: { versionNo: "desc" }, take: 1 } },
          },
        },
      });
      if (!m || m.orgUnitId !== orgUnitId) {
        throw new AppError({
          statusCode: 404,
          code: "EVIDENCE_SOURCE_NOT_FOUND",
          message: "Catatan pemeliharaan M2 tidak ditemukan dalam unit asesmen.",
        });
      }
      if (m.evidence && !canAccessEvidenceSensitivity(ctx, m.evidence)) {
        await denyEvidenceAttachment(
          prisma,
          ctx,
          orgUnitId,
          sourceEntityType,
          sourceEntityId,
          `maintenance_evidence_${m.evidence.sensitivityLevel}`,
          correlationId,
        );
      }
      return {
        referenceCode: `MNT-${m.id.slice(0, 8).toUpperCase()}`,
        evidenceRecordId: m.evidenceId,
        checksumSnapshot: m.evidence?.versions[0]?.sha256Checksum ?? null,
      };
    }
    case "incident": {
      requirePermission(ctx, "m3.ticket.read");
      const inc = await prisma.incident.findUnique({ where: { id: sourceEntityId } });
      if (!inc || inc.orgUnitId !== orgUnitId) {
        throw new AppError({
          statusCode: 404,
          code: "EVIDENCE_SOURCE_NOT_FOUND",
          message: "Insiden M3 tidak ditemukan dalam unit organisasi asesmen.",
        });
      }
      return { referenceCode: inc.incidentNo, evidenceRecordId: null, checksumSnapshot: null };
    }
    case "service_request": {
      requirePermission(ctx, "m3.ticket.read");
      const sr = await prisma.serviceRequest.findUnique({ where: { id: sourceEntityId } });
      if (!sr || sr.orgUnitId !== orgUnitId) {
        throw new AppError({
          statusCode: 404,
          code: "EVIDENCE_SOURCE_NOT_FOUND",
          message: "Permintaan layanan M3 tidak ditemukan dalam unit asesmen.",
        });
      }
      return { referenceCode: sr.requestNo, evidenceRecordId: null, checksumSnapshot: null };
    }
    case "risk": {
      requirePermission(ctx, "m4.risks.read");
      const r = await prisma.risk.findUnique({ where: { id: sourceEntityId } });
      if (!r || r.orgUnitId !== orgUnitId) {
        throw new AppError({
          statusCode: 404,
          code: "EVIDENCE_SOURCE_NOT_FOUND",
          message: "Risiko M4 tidak ditemukan dalam unit organisasi asesmen.",
        });
      }
      return { referenceCode: r.riskCode, evidenceRecordId: null, checksumSnapshot: null };
    }
    case "risk_assessment": {
      requirePermission(ctx, "m4.risks.read");
      const ra = await prisma.riskAssessment.findUnique({
        where: { id: sourceEntityId },
        include: { risk: { select: { riskCode: true, orgUnitId: true } } },
      });
      if (!ra || ra.risk.orgUnitId !== orgUnitId) {
        throw new AppError({
          statusCode: 404,
          code: "EVIDENCE_SOURCE_NOT_FOUND",
          message: "Penilaian risiko M4 tidak ditemukan dalam unit asesmen.",
        });
      }
      return {
        referenceCode: `${ra.risk.riskCode}-${ra.assessmentStage}`,
        evidenceRecordId: null,
        checksumSnapshot: null,
      };
    }
    case "risk_treatment": {
      requirePermission(ctx, "m4.treatments.read");
      const rt = await prisma.riskTreatment.findUnique({
        where: { id: sourceEntityId },
        include: {
          risk: { select: { riskCode: true, orgUnitId: true } },
          evidence: {
            include: { versions: { orderBy: { versionNo: "desc" }, take: 1 } },
          },
        },
      });
      if (!rt || rt.risk.orgUnitId !== orgUnitId) {
        throw new AppError({
          statusCode: 404,
          code: "EVIDENCE_SOURCE_NOT_FOUND",
          message: "Mitigasi risiko M4 tidak ditemukan dalam unit asesmen.",
        });
      }
      if (rt.evidence && !canAccessEvidenceSensitivity(ctx, rt.evidence)) {
        await denyEvidenceAttachment(
          prisma,
          ctx,
          orgUnitId,
          sourceEntityType,
          sourceEntityId,
          `treatment_evidence_${rt.evidence.sensitivityLevel}`,
          correlationId,
        );
      }
      return {
        referenceCode: `${rt.risk.riskCode}-TRT`,
        evidenceRecordId: rt.evidenceId,
        checksumSnapshot: rt.evidence?.versions[0]?.sha256Checksum ?? null,
      };
    }
    case "change_request": {
      requirePermission(ctx, "m5.change.read");
      const ch = await prisma.changeRequest.findUnique({ where: { id: sourceEntityId } });
      if (!ch || ch.orgUnitId !== orgUnitId) {
        throw new AppError({
          statusCode: 404,
          code: "EVIDENCE_SOURCE_NOT_FOUND",
          message: "Permintaan perubahan M5 tidak ditemukan dalam unit asesmen.",
        });
      }
      return { referenceCode: ch.changeNo, evidenceRecordId: null, checksumSnapshot: null };
    }
    case "policy": {
      requirePermission(ctx, "m6.policy.read");
      const p = await prisma.policy.findUnique({
        where: { id: sourceEntityId },
        include: {
          documents: {
            where: { deletedAt: null },
            include: { versions: true },
          },
        },
      });
      if (!p || p.orgUnitId !== orgUnitId) {
        throw new AppError({
          statusCode: 404,
          code: "EVIDENCE_SOURCE_NOT_FOUND",
          message: "Kebijakan M6 tidak ditemukan dalam unit asesmen.",
        });
      }
      if (!hasPrivilegedGovernanceOrAuditRead(ctx.roleCodes)) {
        const hasVisible = p.documents.some((doc) =>
          doc.versions.some((ver) =>
            isVersionVisibleToGeneralUser({
              policyStatus: p.status,
              documentStatus: doc.status,
              versionStatus: ver.status,
              sensitivityLevel: doc.sensitivityLevel,
              effectiveAt: ver.effectiveAt,
              expiresAt: ver.expiresAt,
              actorRoles: ctx.roleCodes,
              now,
            }),
          ),
        );
        if (!hasVisible) {
          await denyEvidenceAttachment(
            prisma,
            ctx,
            orgUnitId,
            sourceEntityType,
            sourceEntityId,
            "policy_not_published_for_role",
            correlationId,
          );
        }
      }
      return { referenceCode: p.policyCode, evidenceRecordId: null, checksumSnapshot: null };
    }
    case "document_version": {
      requirePermission(ctx, "m6.documents.read");
      const dv = await prisma.documentVersion.findUnique({
        where: { id: sourceEntityId },
        include: {
          document: {
            include: { policy: { select: { status: true } } },
          },
          evidenceRecord: true,
        },
      });
      if (!dv || dv.document.orgUnitId !== orgUnitId || dv.document.deletedAt !== null) {
        throw new AppError({
          statusCode: 404,
          code: "EVIDENCE_SOURCE_NOT_FOUND",
          message: "Versi dokumen M6 tidak ditemukan dalam unit asesmen.",
        });
      }
      const docVisible = isVersionVisibleToGeneralUser({
        policyStatus: dv.document.policy.status,
        documentStatus: dv.document.status,
        versionStatus: dv.status,
        sensitivityLevel: dv.document.sensitivityLevel,
        effectiveAt: dv.effectiveAt,
        expiresAt: dv.expiresAt,
        actorRoles: ctx.roleCodes,
        now,
      });
      if (!docVisible || !canAccessEvidenceSensitivity(ctx, dv.evidenceRecord)) {
        await denyEvidenceAttachment(
          prisma,
          ctx,
          orgUnitId,
          sourceEntityType,
          sourceEntityId,
          `document_version_${dv.status}_${dv.document.sensitivityLevel}`,
          correlationId,
        );
      }
      return {
        referenceCode: `${dv.document.docCode}-v${dv.versionNumber}`,
        evidenceRecordId: dv.evidenceRecordId,
        checksumSnapshot: dv.contentChecksumSnapshot,
      };
    }
    case "kpi_calculation": {
      requirePermission(ctx, "m8.kpis.read");
      const calc = await prisma.kpiCalculation.findUnique({
        where: { id: sourceEntityId },
        include: { kpi: { select: { kpiCode: true } } },
      });
      if (!calc || calc.orgUnitId !== orgUnitId) {
        throw new AppError({
          statusCode: 404,
          code: "EVIDENCE_SOURCE_NOT_FOUND",
          message: "Snapshot kalkulasi KPI M8 tidak ditemukan dalam unit asesmen.",
        });
      }
      if (calc.dataClassification !== assessmentDataClassification) {
        await recordAuditEvent(prisma, {
          actorId: ctx.userId,
          actorRoleContext: ctx.roleCodes.join(","),
          action: "ASSESSMENT_EVIDENCE_ATTACH_DENIED",
          entityType: sourceEntityType,
          entityId: sourceEntityId,
          orgUnitId,
          correlationId,
          metadata: {
            reason: `data_classification_mismatch_${calc.dataClassification}_vs_${assessmentDataClassification}`,
          },
          dataClassification: assessmentDataClassification,
        });
        throw new AppError({
          statusCode: 422,
          code: "DATA_CLASSIFICATION_MISMATCH",
          message: `Klasifikasi data snapshot KPI (${calc.dataClassification}) tidak sesuai dengan klasifikasi asesmen (${assessmentDataClassification}).`,
        });
      }
      // Record-based immutable DB snapshot (NO physical file -> evidenceRecordId & checksumSnapshot remain null)
      return {
        referenceCode: calc.calculationCode,
        evidenceRecordId: null,
        checksumSnapshot: null,
      };
    }
    case "service_metric": {
      requirePermission(ctx, "m8.metrics.read");
      const metric = await prisma.serviceMetric.findUnique({
        where: { id: sourceEntityId },
      });
      if (!metric || metric.orgUnitId !== orgUnitId) {
        throw new AppError({
          statusCode: 404,
          code: "EVIDENCE_SOURCE_NOT_FOUND",
          message: "Snapshot metrik layanan M8 tidak ditemukan dalam unit asesmen.",
        });
      }
      if (metric.dataClassification !== assessmentDataClassification) {
        await recordAuditEvent(prisma, {
          actorId: ctx.userId,
          actorRoleContext: ctx.roleCodes.join(","),
          action: "ASSESSMENT_EVIDENCE_ATTACH_DENIED",
          entityType: sourceEntityType,
          entityId: sourceEntityId,
          orgUnitId,
          correlationId,
          metadata: {
            reason: `data_classification_mismatch_${metric.dataClassification}_vs_${assessmentDataClassification}`,
          },
          dataClassification: assessmentDataClassification,
        });
        throw new AppError({
          statusCode: 422,
          code: "DATA_CLASSIFICATION_MISMATCH",
          message: `Klasifikasi data snapshot metrik layanan (${metric.dataClassification}) tidak sesuai dengan klasifikasi asesmen (${assessmentDataClassification}).`,
        });
      }
      return {
        referenceCode: metric.metricCode,
        evidenceRecordId: null,
        checksumSnapshot: null,
      };
    }
    default:
      throw new AppError({
        statusCode: 422,
        code: "UNSUPPORTED_EVIDENCE_SOURCE",
        message: `Sumber bukti ${sourceModule}/${sourceEntityType} tidak didukung.`,
      });
  }
}

async function verifyPhysicalStorageChecksum(
  prisma: PrismaClient,
  evidenceRecordId: string,
  expectedChecksum: string | null,
  storage: StorageAdapter,
): Promise<{ readonly verified: boolean; readonly sha256: string | null }> {
  const rec = await prisma.evidenceRecord.findUnique({
    where: { id: evidenceRecordId },
    include: { versions: { orderBy: { versionNo: "desc" }, take: 1 } },
  });
  const latest = rec?.versions[0];
  if (!latest) return { verified: false, sha256: null };
  try {
    const buf = await storage.getBuffer(latest.storageKey);
    const actualSha = crypto.createHash("sha256").update(buf).digest("hex");
    const matchesVersion = actualSha === latest.sha256Checksum;
    const matchesSnapshot =
      !expectedChecksum || actualSha === expectedChecksum;
    return {
      verified: matchesVersion && matchesSnapshot,
      sha256: actualSha,
    };
  } catch {
    return { verified: false, sha256: null };
  }
}

export async function attachAssessmentEvidence(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  assessmentId: string,
  controlReviewId: string,
  input: {
    readonly sourceModule: string;
    readonly sourceEntityType: string;
    readonly sourceEntityId: string;
    readonly relationNotes?: string | null;
  },
  correlationId: string,
  storage: StorageAdapter = createStorageAdapter(),
) {
  assertAuditorReadOnlyOnM7(ctx.roleCodes);
  requirePermission(ctx, "m7.evidence.attach");

  const assessment = await loadScopedAssessment(prisma, ctx, assessmentId);
  assertAssessmentMutable(assessment.status);

  const review = await prisma.controlReview.findUnique({
    where: { id: controlReviewId },
    include: { criterion: { select: { criteriaCode: true } } },
  });
  if (!review || review.assessmentId !== assessment.id) {
    throw new AppError({
      statusCode: 404,
      code: "CONTROL_REVIEW_NOT_FOUND",
      message: "Butir tinjauan kontrol tidak ditemukan pada asesmen ini.",
    });
  }

  const resolved = await resolveOperationalEvidenceSource(
    prisma,
    ctx,
    assessment.orgUnitId,
    assessment.dataClassification,
    input.sourceModule,
    input.sourceEntityType,
    input.sourceEntityId,
    correlationId,
  );

  // Check file SHA-256 integrity if backed by private storage (without duplicating file!)
  let integrityVerified = false;
  let integrityCheckedAt: Date | null = null;
  if (resolved.evidenceRecordId) {
    const check = await verifyPhysicalStorageChecksum(
      prisma,
      resolved.evidenceRecordId,
      resolved.checksumSnapshot,
      storage,
    );
    integrityVerified = check.verified;
    integrityCheckedAt = new Date();
  } else {
    // Structured DB record (Asset, Incident, Risk, Change, Policy) verified directly against unit-scoped DB entity
    integrityVerified = true;
    integrityCheckedAt = new Date();
  }

  const dup = await prisma.assessmentEvidence.findUnique({
    where: {
      controlReviewId_sourceEntityType_sourceEntityId: {
        controlReviewId: review.id,
        sourceEntityType: input.sourceEntityType,
        sourceEntityId: input.sourceEntityId,
      },
    },
  });
  if (dup) {
    throw new AppError({
      statusCode: 409,
      code: "DUPLICATE_ASSESSMENT_EVIDENCE",
      message: "Bukti ini sudah ditautkan pada butir tinjauan kontrol tersebut.",
    });
  }

  return prisma.$transaction(async (tx) => {
    const linked = await tx.assessmentEvidence.create({
      data: {
        controlReviewId: review.id,
        evidenceRecordId: resolved.evidenceRecordId,
        sourceModule: input.sourceModule.toUpperCase(),
        sourceEntityType: input.sourceEntityType,
        sourceEntityId: input.sourceEntityId,
        sourceReferenceCode: resolved.referenceCode,
        checksumSnapshot: resolved.checksumSnapshot,
        integrityVerified,
        integrityCheckedAt,
        relevanceStatus: "PENDING",
        relationNotes: input.relationNotes?.trim() || null,
        linkedById: ctx.userId,
      },
    });

    await tx.assessmentHistory.create({
      data: {
        assessmentId: assessment.id,
        actorId: ctx.userId,
        eventType: "EVIDENCE_ATTACHED",
        fromStatus: assessment.status,
        toStatus: assessment.status,
        comment: `Bukti ${resolved.referenceCode} (${input.sourceModule}) ditautkan ke kriteria ${review.criterion.criteriaCode}.`,
        metadataJson: {
          controlReviewId: review.id,
          sourceModule: input.sourceModule,
          sourceEntityType: input.sourceEntityType,
          sourceReferenceCode: resolved.referenceCode,
          integrityVerified,
        },
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "ASSESSMENT_EVIDENCE_ATTACHED",
      entityType: "assessment_evidence",
      entityId: linked.id,
      orgUnitId: assessment.orgUnitId,
      correlationId,
      metadata: {
        assessmentCode: assessment.assessmentCode,
        sourceReferenceCode: resolved.referenceCode,
        integrityVerified,
      },
      dataClassification: assessment.dataClassification,
    });

    return linked;
  });
}

export async function verifyAssessmentEvidence(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  assessmentId: string,
  assessmentEvidenceId: string,
  input: {
    readonly relevanceStatus: EvidenceVerificationOutcome;
    readonly verificationNotes: string;
  },
  correlationId: string,
  storage: StorageAdapter = createStorageAdapter(),
) {
  assertAuditorReadOnlyOnM7(ctx.roleCodes);
  assertGovernanceAuthorityOnM7(ctx.roleCodes);
  requirePermission(ctx, "m7.evidence.review");

  const assessment = await loadScopedAssessment(prisma, ctx, assessmentId);
  assertAssessmentMutable(assessment.status);

  const item = await prisma.assessmentEvidence.findUnique({
    where: { id: assessmentEvidenceId },
    include: { controlReview: { select: { id: true, assessmentId: true } } },
  });
  if (!item || item.controlReview.assessmentId !== assessment.id) {
    throw new AppError({
      statusCode: 404,
      code: "ASSESSMENT_EVIDENCE_NOT_FOUND",
      message: "Tautan bukti asesmen tidak ditemukan.",
    });
  }

  let integrityVerified = item.integrityVerified;
  if (item.evidenceRecordId) {
    const liveCheck = await verifyPhysicalStorageChecksum(
      prisma,
      item.evidenceRecordId,
      item.checksumSnapshot,
      storage,
    );
    integrityVerified = liveCheck.verified;
  }

  assertEvidenceVerificationDecision({
    hasFileEvidence: Boolean(item.evidenceRecordId),
    integrityVerified,
    relevanceStatus: input.relevanceStatus,
    verificationNotes: input.verificationNotes,
  });

  const now = new Date();
  return prisma.$transaction(async (tx) => {
    const updated = await tx.assessmentEvidence.update({
      where: { id: item.id },
      data: {
        integrityVerified,
        integrityCheckedAt: now,
        relevanceStatus: input.relevanceStatus,
        verificationNotes: input.verificationNotes.trim(),
        verifiedById: ctx.userId,
        verifiedAt: now,
      },
    });

    await tx.assessmentHistory.create({
      data: {
        assessmentId: assessment.id,
        actorId: ctx.userId,
        eventType:
          input.relevanceStatus === "REJECTED"
            ? "EVIDENCE_REJECTED"
            : "EVIDENCE_VERIFIED",
        fromStatus: assessment.status,
        toStatus: assessment.status,
        comment: `Verifikasi bukti ${item.sourceReferenceCode}: ${input.relevanceStatus} (integritas=${integrityVerified}).`,
        metadataJson: {
          assessmentEvidenceId: item.id,
          integrityVerified,
          relevanceStatus: input.relevanceStatus,
        },
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action:
        input.relevanceStatus === "REJECTED"
          ? "ASSESSMENT_EVIDENCE_REJECTED"
          : "ASSESSMENT_EVIDENCE_VERIFIED",
      entityType: "assessment_evidence",
      entityId: updated.id,
      orgUnitId: assessment.orgUnitId,
      correlationId,
      metadata: {
        assessmentCode: assessment.assessmentCode,
        sourceReferenceCode: item.sourceReferenceCode,
        integrityVerified,
        relevanceStatus: input.relevanceStatus,
      },
      dataClassification: assessment.dataClassification,
    });

    return updated;
  });
}

export async function evaluateControlReview(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  assessmentId: string,
  controlReviewId: string,
  input: {
    readonly version: number;
    readonly readinessStatus: ControlReadinessStatus;
    readonly evidenceSufficiency: EvidenceSufficiencyStatus;
    readonly assessorNotes?: string;
    readonly rationale: string;
    readonly limitations?: string | null;
  },
  correlationId: string,
) {
  assertAuditorReadOnlyOnM7(ctx.roleCodes);
  assertGovernanceAuthorityOnM7(ctx.roleCodes);
  requirePermission(ctx, "m7.assessment.execute");

  const assessment = await loadScopedAssessment(prisma, ctx, assessmentId);
  assertAssessmentMutable(assessment.status);

  const review = await prisma.controlReview.findUnique({
    where: { id: controlReviewId },
    include: {
      criterion: { select: { criteriaCode: true } },
      evidenceItems: { select: { relevanceStatus: true } },
    },
  });
  if (!review || review.assessmentId !== assessment.id) {
    throw new AppError({
      statusCode: 404,
      code: "CONTROL_REVIEW_NOT_FOUND",
      message: "Butir tinjauan kontrol tidak ditemukan pada asesmen ini.",
    });
  }
  assertOptimisticVersion(review.version, input.version, "tinjauan kontrol");

  const verifiedRelevantCount = review.evidenceItems.filter(
    (e) => e.relevanceStatus === "VERIFIED_RELEVANT",
  ).length;

  assertValidControlReviewOutcome({
    readinessStatus: input.readinessStatus,
    evidenceSufficiency: input.evidenceSufficiency,
    rationale: input.rationale,
    verifiedRelevantEvidenceCount: verifiedRelevantCount,
  });

  const now = new Date();
  return prisma.$transaction(async (tx) => {
    let nextAssessmentStatus = assessment.status;
    if (
      assessment.status === "PLANNED" ||
      assessment.status === "REVISION_REQUIRED"
    ) {
      await tx.assessmentRecord.update({
        where: { id: assessment.id },
        data: { status: "IN_PROGRESS", version: { increment: 1 } },
      });
      nextAssessmentStatus = "IN_PROGRESS";
    }

    const updated = await tx.controlReview.update({
      where: { id: review.id },
      data: {
        readinessStatus: input.readinessStatus,
        evidenceSufficiency: input.evidenceSufficiency,
        ...(input.assessorNotes !== undefined
          ? { assessorNotes: input.assessorNotes.trim() }
          : {}),
        rationale: input.rationale.trim(),
        ...(input.limitations !== undefined
          ? { limitations: input.limitations?.trim() || null }
          : {}),
        reviewedById: ctx.userId,
        reviewedAt: now,
        version: { increment: 1 },
      },
    });

    await tx.assessmentHistory.create({
      data: {
        assessmentId: assessment.id,
        actorId: ctx.userId,
        eventType: "CONTROL_REVIEW_RECORDED",
        fromStatus: assessment.status,
        toStatus: nextAssessmentStatus,
        comment: `Evaluasi ${review.criterion.criteriaCode}: ${input.readinessStatus} / ${input.evidenceSufficiency}.`,
        metadataJson: {
          controlReviewId: review.id,
          readinessStatus: input.readinessStatus,
          evidenceSufficiency: input.evidenceSufficiency,
          verifiedRelevantCount,
        },
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "CONTROL_REVIEW_UPDATED",
      entityType: "control_review",
      entityId: updated.id,
      orgUnitId: assessment.orgUnitId,
      correlationId,
      metadata: {
        assessmentCode: assessment.assessmentCode,
        criteriaCode: review.criterion.criteriaCode,
        readinessStatus: updated.readinessStatus,
      },
      dataClassification: assessment.dataClassification,
    });

    return updated;
  });
}

export async function createAssessmentGap(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  assessmentId: string,
  input: {
    readonly controlReviewId: string;
    readonly gapCategory: string;
    readonly expectedCondition: string;
    readonly observedCondition: string;
    readonly explanation: string;
    readonly potentialImpact: string;
    readonly assessorNotes?: string | null;
  },
  correlationId: string,
) {
  assertAuditorReadOnlyOnM7(ctx.roleCodes);
  assertGovernanceAuthorityOnM7(ctx.roleCodes);
  requirePermission(ctx, "m7.gaps.create");

  const assessment = await loadScopedAssessment(prisma, ctx, assessmentId);
  assertAssessmentMutable(assessment.status);

  const review = await prisma.controlReview.findUnique({
    where: { id: input.controlReviewId },
  });
  if (!review || review.assessmentId !== assessment.id) {
    throw new AppError({
      statusCode: 404,
      code: "CONTROL_REVIEW_NOT_FOUND",
      message: "Butir tinjauan kontrol tidak ditemukan pada asesmen ini.",
    });
  }

  assertValidGapInput(input);

  const now = new Date();
  return prisma.$transaction(async (tx) => {
    const gapCode = await nextSequence(tx, "GAP", now);
    const created = await tx.assessmentGap.create({
      data: {
        gapCode,
        assessmentId: assessment.id,
        controlReviewId: review.id,
        criterionId: review.criterionId,
        gapCategory: input.gapCategory,
        expectedCondition: input.expectedCondition.trim(),
        observedCondition: input.observedCondition.trim(),
        explanation: input.explanation.trim(),
        potentialImpact: input.potentialImpact.trim(),
        assessorNotes: input.assessorNotes?.trim() || null,
        status: "OPEN",
        identifiedById: ctx.userId,
        dataClassification: assessment.dataClassification,
      },
    });

    await tx.assessmentHistory.create({
      data: {
        assessmentId: assessment.id,
        actorId: ctx.userId,
        eventType: "GAP_IDENTIFIED",
        fromStatus: assessment.status,
        toStatus: assessment.status,
        comment: `Kesenjangan ${created.gapCode} (${created.gapCategory}) dicatat.`,
        metadataJson: { gapId: created.id, gapCode: created.gapCode },
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "ASSESSMENT_GAP_IDENTIFIED",
      entityType: "assessment_gap",
      entityId: created.id,
      orgUnitId: assessment.orgUnitId,
      correlationId,
      metadata: {
        assessmentCode: assessment.assessmentCode,
        gapCode: created.gapCode,
        gapCategory: created.gapCategory,
      },
      dataClassification: assessment.dataClassification,
    });

    return created;
  });
}

export async function updateAssessmentGapStatus(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  assessmentId: string,
  gapId: string,
  input: {
    readonly status: AssessmentGapStatus;
    readonly assessorNotes?: string | null;
  },
  correlationId: string,
) {
  assertAuditorReadOnlyOnM7(ctx.roleCodes);
  assertGovernanceAuthorityOnM7(ctx.roleCodes);
  requirePermission(ctx, "m7.gaps.create");

  const assessment = await loadScopedAssessment(prisma, ctx, assessmentId);
  assertAssessmentMutable(assessment.status);

  const gap = await prisma.assessmentGap.findUnique({ where: { id: gapId } });
  if (!gap || gap.assessmentId !== assessment.id) {
    throw new AppError({
      statusCode: 404,
      code: "ASSESSMENT_GAP_NOT_FOUND",
      message: "Kesenjangan tidak ditemukan pada asesmen ini.",
    });
  }

  return prisma.$transaction(async (tx) => {
    const updated = await tx.assessmentGap.update({
      where: { id: gap.id },
      data: {
        status: input.status,
        ...(input.assessorNotes !== undefined
          ? { assessorNotes: input.assessorNotes?.trim() || null }
          : {}),
      },
    });

    await tx.assessmentHistory.create({
      data: {
        assessmentId: assessment.id,
        actorId: ctx.userId,
        eventType: "GAP_STATUS_UPDATED",
        fromStatus: assessment.status,
        toStatus: assessment.status,
        comment: `Status kesenjangan ${gap.gapCode} diubah dari ${gap.status} ke ${updated.status}.`,
        metadataJson: {
          gapId: gap.id,
          gapCode: gap.gapCode,
          fromGapStatus: gap.status,
          toGapStatus: updated.status,
        },
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "ASSESSMENT_GAP_UPDATED",
      entityType: "assessment_gap",
      entityId: updated.id,
      orgUnitId: assessment.orgUnitId,
      correlationId,
      metadata: {
        assessmentCode: assessment.assessmentCode,
        gapCode: gap.gapCode,
        fromGapStatus: gap.status,
        toGapStatus: updated.status,
      },
      dataClassification: assessment.dataClassification,
    });

    return updated;
  });
}

export async function createAssessmentRecommendation(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  assessmentId: string,
  input: {
    readonly gapId: string;
    readonly title: string;
    readonly description: string;
    readonly rationale: string;
    readonly expectedImprovement?: string | null;
    readonly suggestedPriority?: PriorityLevel;
    readonly ownerId?: string | null;
  },
  correlationId: string,
) {
  assertAuditorReadOnlyOnM7(ctx.roleCodes);
  assertGovernanceAuthorityOnM7(ctx.roleCodes);
  requirePermission(ctx, "m7.recommendations.create");

  const assessment = await loadScopedAssessment(prisma, ctx, assessmentId);
  assertAssessmentMutable(assessment.status);

  const gap = await prisma.assessmentGap.findUnique({ where: { id: input.gapId } });
  if (!gap || gap.assessmentId !== assessment.id) {
    throw new AppError({
      statusCode: 404,
      code: "ASSESSMENT_GAP_NOT_FOUND",
      message: "Kesenjangan terkait tidak ditemukan pada asesmen ini.",
    });
  }

  assertValidRecommendationInput(input);

  const now = new Date();
  return prisma.$transaction(async (tx) => {
    const recommendationCode = await nextSequence(tx, "REC", now);
    const created = await tx.assessmentRecommendation.create({
      data: {
        recommendationCode,
        assessmentId: assessment.id,
        gapId: gap.id,
        title: input.title.trim(),
        description: input.description.trim(),
        rationale: input.rationale.trim(),
        expectedImprovement: input.expectedImprovement?.trim() || null,
        suggestedPriority: input.suggestedPriority ?? "MEDIUM",
        ownerId: input.ownerId ?? null,
        createdById: ctx.userId,
        dataClassification: assessment.dataClassification,
      },
    });

    await tx.assessmentHistory.create({
      data: {
        assessmentId: assessment.id,
        actorId: ctx.userId,
        eventType: "RECOMMENDATION_RECORDED",
        fromStatus: assessment.status,
        toStatus: assessment.status,
        comment: `Rekomendasi ${created.recommendationCode} ditautkan ke ${gap.gapCode}.`,
        metadataJson: {
          recommendationId: created.id,
          gapCode: gap.gapCode,
          suggestedPriority: created.suggestedPriority,
        },
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "ASSESSMENT_RECOMMENDATION_CREATED",
      entityType: "assessment_recommendation",
      entityId: created.id,
      orgUnitId: assessment.orgUnitId,
      correlationId,
      metadata: {
        assessmentCode: assessment.assessmentCode,
        recommendationCode: created.recommendationCode,
        gapCode: gap.gapCode,
      },
      dataClassification: assessment.dataClassification,
    });

    return created;
  });
}

export async function submitAssessmentForReview(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  assessmentId: string,
  comment: string | undefined,
  correlationId: string,
) {
  assertAuditorReadOnlyOnM7(ctx.roleCodes);
  assertGovernanceAuthorityOnM7(ctx.roleCodes);
  requirePermission(ctx, "m7.assessments.submit");

  const assessment = await loadScopedAssessment(prisma, ctx, assessmentId);
  assertValidAssessmentTransition(assessment.status, "SUBMITTED");

  const reviews = await prisma.controlReview.findMany({
    where: { assessmentId: assessment.id },
    select: { isMandatory: true, readinessStatus: true },
  });
  assertAssessmentReadyForSubmission(reviews);

  const now = new Date();
  return prisma.$transaction(async (tx) => {
    const updated = await tx.assessmentRecord.update({
      where: { id: assessment.id },
      data: {
        status: "SUBMITTED",
        submittedAt: now,
        version: { increment: 1 },
      },
    });

    await tx.assessmentHistory.create({
      data: {
        assessmentId: updated.id,
        actorId: ctx.userId,
        eventType: "ASSESSMENT_SUBMITTED",
        fromStatus: assessment.status,
        toStatus: "SUBMITTED",
        comment: comment?.trim() || "Asesmen diajukan untuk tinjauan.",
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "ASSESSMENT_SUBMITTED",
      entityType: "assessment_record",
      entityId: updated.id,
      orgUnitId: updated.orgUnitId,
      correlationId,
      metadata: { assessmentCode: updated.assessmentCode },
      dataClassification: updated.dataClassification,
    });

    return updated;
  });
}

export async function reviewAssessment(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  assessmentId: string,
  input: {
    readonly decision: "REVIEWED" | "REVISION_REQUIRED";
    readonly comment: string;
  },
  correlationId: string,
) {
  assertAuditorReadOnlyOnM7(ctx.roleCodes);
  assertGovernanceAuthorityOnM7(ctx.roleCodes);
  requirePermission(ctx, "m7.assessments.review");

  const assessment = await loadScopedAssessment(prisma, ctx, assessmentId);
  assertValidAssessmentTransition(assessment.status, input.decision);

  const now = new Date();
  return prisma.$transaction(async (tx) => {
    const updated = await tx.assessmentRecord.update({
      where: { id: assessment.id },
      data: {
        status: input.decision,
        reviewerId: ctx.userId,
        reviewedAt: now,
        version: { increment: 1 },
      },
    });

    await tx.assessmentHistory.create({
      data: {
        assessmentId: updated.id,
        actorId: ctx.userId,
        eventType:
          input.decision === "REVIEWED"
            ? "ASSESSMENT_REVIEWED"
            : "ASSESSMENT_REVISION_REQUESTED",
        fromStatus: assessment.status,
        toStatus: input.decision,
        comment: input.comment.trim(),
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action:
        input.decision === "REVIEWED"
          ? "ASSESSMENT_REVIEWED"
          : "ASSESSMENT_REVISION_REQUESTED",
      entityType: "assessment_record",
      entityId: updated.id,
      orgUnitId: updated.orgUnitId,
      correlationId,
      metadata: {
        assessmentCode: updated.assessmentCode,
        decision: input.decision,
      },
      dataClassification: updated.dataClassification,
    });

    return updated;
  });
}

export async function finalizeAssessment(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  assessmentId: string,
  input: {
    readonly limitationsNote: string;
    readonly comment?: string;
  },
  correlationId: string,
) {
  assertAuditorReadOnlyOnM7(ctx.roleCodes);
  assertGovernanceAuthorityOnM7(ctx.roleCodes);
  requirePermission(ctx, "m7.assessments.finalize");

  const assessment = await loadScopedAssessment(prisma, ctx, assessmentId);
  const reviews = await prisma.controlReview.findMany({
    where: { assessmentId: assessment.id },
    select: { isMandatory: true, readinessStatus: true },
  });

  assertAssessmentReadyForFinalization({
    status: assessment.status,
    reviews,
    limitationsNote: input.limitationsNote,
  });

  const now = new Date();
  return prisma.$transaction(async (tx) => {
    const finalized = await tx.assessmentRecord.update({
      where: { id: assessment.id },
      data: {
        status: "FINALIZED",
        limitationsNote: input.limitationsNote.trim(),
        finalizedAt: now,
        finalizedById: ctx.userId,
        version: { increment: 1 },
      },
    });

    await tx.assessmentHistory.create({
      data: {
        assessmentId: finalized.id,
        actorId: ctx.userId,
        eventType: "ASSESSMENT_FINALIZED",
        fromStatus: assessment.status,
        toStatus: "FINALIZED",
        comment:
          input.comment?.trim() ||
          "Asesmen tata kelola difinalisasi dan dikunci secara historis.",
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "ASSESSMENT_FINALIZED",
      entityType: "assessment_record",
      entityId: finalized.id,
      orgUnitId: finalized.orgUnitId,
      correlationId,
      metadata: {
        assessmentCode: finalized.assessmentCode,
        reviewType: finalized.reviewType,
        isOfficialIsacaAssessment: false,
      },
      dataClassification: finalized.dataClassification,
    });

    return finalized;
  });
}

export async function generateAssessmentReport(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  assessmentId: string,
  correlationId: string,
) {
  requirePermission(ctx, "m7.reports.export");
  const detail = await getAssessmentDetail(prisma, ctx, assessmentId);

  const readinessBreakdown: Record<string, number> = {
    NOT_EVALUATED: 0,
    EVIDENCED: 0,
    PARTIALLY_EVIDENCED: 0,
    NOT_EVIDENCED: 0,
    NOT_APPLICABLE: 0,
  };
  const provenanceBreakdown: Record<string, number> = {};
  const verificationBreakdown: Record<string, number> = {};

  let totalEvidence = 0;
  let integrityVerifiedCount = 0;
  let verifiedRelevantCount = 0;
  let integrityOnlyNotRelevantCount = 0;
  let rejectedEvidenceCount = 0;

  for (const rev of detail.controlReviews) {
    readinessBreakdown[rev.readinessStatus] =
      (readinessBreakdown[rev.readinessStatus] ?? 0) + 1;
    provenanceBreakdown[rev.criterion.sourceType] =
      (provenanceBreakdown[rev.criterion.sourceType] ?? 0) + 1;
    verificationBreakdown[rev.criterion.verificationStatus] =
      (verificationBreakdown[rev.criterion.verificationStatus] ?? 0) + 1;

    for (const ev of rev.evidenceItems) {
      totalEvidence++;
      if (ev.integrityVerified) integrityVerifiedCount++;
      if (ev.relevanceStatus === "VERIFIED_RELEVANT") verifiedRelevantCount++;
      else if (ev.relevanceStatus === "INTEGRITY_ONLY_NOT_RELEVANT")
        integrityOnlyNotRelevantCount++;
      else if (ev.relevanceStatus === "REJECTED") rejectedEvidenceCount++;
    }
  }

  await recordAuditEvent(prisma, {
    actorId: ctx.userId,
    actorRoleContext: ctx.roleCodes.join(","),
    action: "ASSESSMENT_REPORT_EXPORTED",
    entityType: "assessment_record",
    entityId: detail.id,
    orgUnitId: detail.orgUnitId,
    correlationId,
    metadata: {
      assessmentCode: detail.assessmentCode,
      totalCriteria: detail.controlReviews.length,
      totalGaps: detail.gaps.length,
      totalRecommendations: detail.recommendations.length,
    },
    dataClassification: detail.dataClassification,
  });

  return {
    reportLabel: "STRUCTURED CONTROL-EVIDENCE REVIEW",
    nonCertificationDisclaimer:
      "Laporan ini merupakan hasil Structured Control-Evidence & Traceability Review internal GOVLAB (is_official_isaca_assessment = false). Bukan skor kapabilitas, maturity level, maupun asesmen sertifikasi resmi ISACA COBIT 7.",
    generatedAtUtc: new Date().toISOString(),
    generatedBy: {
      userId: ctx.userId,
      fullName: ctx.fullName,
      roles: ctx.roleCodes,
    },
    assessment: {
      id: detail.id,
      assessmentCode: detail.assessmentCode,
      title: detail.title,
      purpose: detail.purpose,
      reviewType: detail.reviewType,
      assessmentTierMetadata: detail.assessmentTierMetadata,
      methodVersion: detail.methodVersion,
      isOfficialIsacaAssessment: detail.isOfficialIsacaAssessment,
      status: detail.status,
      dataClassification: detail.dataClassification,
      periodStart: detail.periodStart,
      periodEnd: detail.periodEnd,
      scopeDescription: detail.scopeDescription,
      includedModules: detail.includedModules,
      limitationsNote: detail.limitationsNote,
      orgUnit: detail.orgUnit,
      frameworkVersion: detail.frameworkVersion,
      coordinator: detail.coordinator,
      assessor: detail.assessor,
      reviewer: detail.reviewer,
      finalizedBy: detail.finalizedBy,
      finalizedAt: detail.finalizedAt,
    },
    summaryCounts: {
      totalCriteria: detail.controlReviews.length,
      readinessBreakdown,
      provenanceBreakdown,
      verificationBreakdown,
      evidence: {
        totalLinked: totalEvidence,
        integrityVerifiedCount,
        verifiedRelevantCount,
        integrityOnlyNotRelevantCount,
        rejectedEvidenceCount,
      },
      totalGaps: detail.gaps.length,
      totalRecommendations: detail.recommendations.length,
    },
    controlReviews: detail.controlReviews,
    gaps: detail.gaps,
    recommendations: detail.recommendations,
    timeline: detail.history,
  };
}
