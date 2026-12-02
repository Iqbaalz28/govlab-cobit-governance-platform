/**
 * GOVLAB Modular Monolith — Server Layer Boundary Anchor (Sprint 0)
 *
 * Layering convention (design/07_FINAL_SYSTEM_ARCHITECTURE.md):
 * - src/server/application/    : Use-case orchestrators, DTO validation, transaction boundaries
 * - src/server/domain/         : Pure business rules, state machines, SLA/KPI/Risk calculators, SoD guards
 * - src/server/infrastructure/ : Prisma repositories, Private StorageAdapter, AuditLogger
 *
 * Business modules (F0, M1-M9) are intentionally NOT created in Sprint 0.
 */

export const ARCHITECTURE_STYLE = "MODULAR_MONOLITH" as const;

export const SERVER_LAYERS = [
  "application",
  "domain",
  "infrastructure",
] as const;
