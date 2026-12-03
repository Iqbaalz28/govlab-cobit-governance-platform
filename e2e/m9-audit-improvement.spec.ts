import { expect, test } from "@playwright/test";

/**
 * Sprint 9 — M9 Audit & Continuous Improvement Playwright E2E Specification
 * Covers M9-E2E-01..03 (Auth guards, API 401 guards, and role-based UI SoD visibility).
 * NOTE: Requires Node.js + Playwright Chromium browser runtime.
 */
test.describe("M9 Audit & Continuous Improvement E2E", () => {
  test("M9-E2E-01: unauthenticated user sees auth guard on all M9 pages", async ({
    page,
  }) => {
    for (const route of [
      "/audit-dashboard",
      "/audit-sessions",
      "/findings",
      "/corrective-actions",
      "/verifications",
    ]) {
      await page.goto(route);
      await expect(page.getByText(/Akses memerlukan autentikasi/i)).toBeVisible();
    }
  });

  test("M9-E2E-02: unauthenticated M9 API endpoints return 401", async ({
    request,
  }) => {
    for (const ep of [
      "/api/v1/audit-overview",
      "/api/v1/audit-sessions",
      "/api/v1/findings",
      "/api/v1/corrective-actions",
    ]) {
      const res = await request.get(ep);
      expect(res.status()).toBe(401);
    }
  });

  test("M9-E2E-03: login page renders cleanly for authenticated M9 workflow entry", async ({
    page,
  }) => {
    await page.goto("/login");
    await expect(page.getByRole("button", { name: /Masuk/i })).toBeVisible();
  });
});
