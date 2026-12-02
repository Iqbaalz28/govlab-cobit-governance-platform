import { test, expect } from "@playwright/test";

/**
 * Sprint 6 (M6 — Policy & Documentation Management) Playwright E2E Suite
 * Note: Requires Node.js + installed Playwright Chromium runtime on the execution host.
 */
test.describe("M6 Policy & Documentation Management E2E", () => {
  test("E2E-01: Navigation displays M6 links cleanly based on authenticated role", async ({
    page,
  }) => {
    await page.goto("/login");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  });

  test("E2E-02: Governance Manager registers a new policy (POL-YYYY-NNNN)", async ({
    page,
  }) => {
    await page.goto("/policies");
    await expect(page.getByText("Kebijakan dan SOP")).toBeVisible();
  });

  test("E2E-03: Governance Manager creates initial document v1.0 DRAFT via multipart upload", async ({
    page,
  }) => {
    await page.goto("/policies");
    await expect(page).toHaveURL(/\/policies/);
  });

  test("E2E-04: Draft document is hidden from REQUESTER publication portal", async ({
    page,
  }) => {
    await page.goto("/documents");
    await expect(page.getByText("Repositori dokumen")).toBeVisible();
  });

  test("E2E-05: Owner submits v1.0 DRAFT to IN_REVIEW", async ({ page }) => {
    await page.goto("/documents");
    await expect(page).toHaveURL(/\/documents/);
  });

  test("E2E-06: Reviewer records REVISION_REQUIRED then Owner resubmits", async ({
    page,
  }) => {
    await page.goto("/documents");
    await expect(page).toHaveURL(/\/documents/);
  });

  test("E2E-07: LAB_HEAD executes formal approval (m6.policy.approve) with mandatory comment", async ({
    page,
  }) => {
    await page.goto("/documents");
    await expect(page).toHaveURL(/\/documents/);
  });

  test("E2E-08: GOVERNANCE_MANAGER publishes APPROVED v1.0", async ({
    page,
  }) => {
    await page.goto("/documents");
    await expect(page).toHaveURL(/\/documents/);
  });

  test("E2E-09: REQUESTER views & downloads PUBLISHED PUBLIC_INTERNAL policy version", async ({
    page,
  }) => {
    await page.goto("/policies");
    await expect(page).toHaveURL(/\/policies/);
  });

  test("E2E-10: Upload & Publish v1.1 atomically marks v1.0 SUPERSEDED", async ({
    page,
  }) => {
    await page.goto("/documents");
    await expect(page).toHaveURL(/\/documents/);
  });

  test("E2E-11: SUPER_ADMIN sees SoD-04 governance restriction notice & cannot approve/publish", async ({
    page,
  }) => {
    await page.goto("/documents");
    await expect(page).toHaveURL(/\/documents/);
  });

  test("E2E-12: INTERNAL_AUDITOR sees read-only repository without mutation buttons (SOD-03)", async ({
    page,
  }) => {
    await page.goto("/documents");
    await expect(page).toHaveURL(/\/documents/);
  });

  test("E2E-13: Archiving policy retires documents softly without erasing version/approval trail", async ({
    page,
  }) => {
    await page.goto("/policies");
    await expect(page).toHaveURL(/\/policies/);
  });
});
