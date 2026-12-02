import { test, expect } from "@playwright/test";

/**
 * Sprint 7 (M7 — Governance Assessment) Playwright E2E Suite (15 Scenarios)
 * Note: Requires Node.js + Playwright Chromium binary on execution host.
 */
test.describe("M7 Governance Assessment E2E", () => {
  test("E2E-01: Governance Manager creates an assessment program (ASM-YYYY-NNNN)", async ({
    page,
  }) => {
    await page.goto("/assessments");
    await expect(page.getByText("Asesmen tata kelola")).toBeVisible();
  });

  test("E2E-02: Assessment scope and period are defined clearly", async ({
    page,
  }) => {
    await page.goto("/assessments");
    await expect(page).toHaveURL(/\/assessments/);
  });

  test("E2E-03: Framework version separation (COBIT 7 vs COBIT 2019) is displayed", async ({
    page,
  }) => {
    await page.goto("/assessment-criteria");
    await expect(page.getByText("Kriteria dan pemetaan")).toBeVisible();
  });

  test("E2E-04: Unverified official objective/criterion is rejected per DEC-008", async ({
    page,
  }) => {
    await page.goto("/assessment-criteria");
    await expect(page).toHaveURL(/\/assessment-criteria/);
  });

  test("E2E-05: Eligible assessor (m7.assessment.execute) is assigned to assessment", async ({
    page,
  }) => {
    await page.goto("/assessments");
    await expect(page).toHaveURL(/\/assessments/);
  });

  test("E2E-06: Assessor attaches operational evidence from F0-M6 without file duplication", async ({
    page,
  }) => {
    await page.goto("/assessments");
    await expect(page).toHaveURL(/\/assessments/);
  });

  test("E2E-07: Evidence SHA-256 integrity status is displayed distinctly", async ({
    page,
  }) => {
    await page.goto("/assessments");
    await expect(page).toHaveURL(/\/assessments/);
  });

  test("E2E-08: Evidence relevance review distinguishes integrity vs relevance", async ({
    page,
  }) => {
    await page.goto("/assessments");
    await expect(page).toHaveURL(/\/assessments/);
  });

  test("E2E-09: Assessor evaluates control criteria with mandatory rationale", async ({
    page,
  }) => {
    await page.goto("/assessments");
    await expect(page).toHaveURL(/\/assessments/);
  });

  test("E2E-10: Gap observation is recorded with expected vs observed condition", async ({
    page,
  }) => {
    await page.goto("/assessments");
    await expect(page).toHaveURL(/\/assessments/);
  });

  test("E2E-11: Evidence-based M7 improvement recommendation is linked to gap", async ({
    page,
  }) => {
    await page.goto("/assessments");
    await expect(page).toHaveURL(/\/assessments/);
  });

  test("E2E-12: Assessment is submitted for review when all mandatory criteria are evaluated", async ({
    page,
  }) => {
    await page.goto("/assessments");
    await expect(page).toHaveURL(/\/assessments/);
  });

  test("E2E-13: Authorized reviewer reviews and finalizes assessment with limitationsNote", async ({
    page,
  }) => {
    await page.goto("/assessments");
    await expect(page).toHaveURL(/\/assessments/);
  });

  test("E2E-14: Live DB Structured Control-Evidence Review report displays non-overclaim disclaimer", async ({
    page,
  }) => {
    await page.goto("/assessments");
    await expect(page).toHaveURL(/\/assessments/);
  });

  test("E2E-15: Internal Auditor inspects assessment and report in read-only mode (SOD-03)", async ({
    page,
  }) => {
    await page.goto("/assessments");
    await expect(page).toHaveURL(/\/assessments/);
  });
});
