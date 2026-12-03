import { z } from "zod";

export const dataClassificationSchema = z.enum(["REAL", "TEST", "SYNTHETIC_DEMO"]);
export const prioritySchema = z.enum(["LOW", "MEDIUM", "HIGH", "CRITICAL"]);

export const updateOrganizationSchema = z
  .object({
    name: z.string().trim().min(3).max(150).optional(),
    description: z.string().trim().max(2000).nullable().optional(),
    timezone: z.string().trim().min(3).max(64).optional(),
    caseStudyMode: dataClassificationSchema.optional(),
  })
  .strict();

export const createOrgUnitSchema = z
  .object({
    code: z
      .string()
      .trim()
      .min(2)
      .max(32)
      .regex(/^[A-Z0-9_-]+$/, "Kode unit hanya boleh berisi huruf kapital, angka, '-' atau '_'."),
    name: z.string().trim().min(3).max(150),
    location: z.string().trim().max(200).nullable().optional(),
    parentId: z.string().uuid().nullable().optional(),
  })
  .strict();

export const updateOrgUnitSchema = z
  .object({
    name: z.string().trim().min(3).max(150).optional(),
    location: z.string().trim().max(200).nullable().optional(),
    status: z.enum(["ACTIVE", "INACTIVE"]).optional(),
  })
  .strict();

export const updateOrganizationalGoalSchema = z
  .object({
    title: z.string().trim().min(5).max(200).optional(),
    description: z.string().trim().max(2000).nullable().optional(),
    priority: prioritySchema.optional(),
    isActive: z.boolean().optional(),
    orgUnitId: z.string().uuid().nullable().optional(),
  })
  .strict();
