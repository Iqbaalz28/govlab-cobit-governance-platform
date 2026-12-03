import { expect, test } from "@playwright/test";

/**
 * Sprint 10 — Full-System Integration & M1 Unified Governance E2E Specification
 * Covers /dashboard, /organization, /reports, / landing page, and DEM-01..DEM-07 auth guards.
 * NOTE: Requires Node.js + Playwright Chromium browser runtime.
 */
test.describe("Sprint 10 Full-System GOVLAB E2E (F0 + M1–M9)", () => {
  test("S10-E2E-01: public landing page renders cleanly without stale Sprint 0 placeholders", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page.getByText(/Instrumen tata kelola/i)).toBeVisible();
    await expect(page.getByRole("link", { name: /Buka ringkasan tata kelola/i })).toBeVisible();
  });

  test("S10-E2E-02: unauthenticated user sees auth guard on /dashboard, /organization, /reports", async ({
    page,
  }) => {
    for (const route of ["/dashboard", "/organization", "/reports"]) {
      await page.goto(route);
      await expect(page.getByText(/Akses memerlukan autentikasi/i)).toBeVisible();
    }
  });

  test("S10-E2E-03: unauthenticated M1 API endpoints return 401", async ({
    request,
  }) => {
    for (const ep of [
      "/api/v1/organization",
      "/api/v1/dashboard/summary",
      "/api/v1/reports/export?module=executive_summary",
    ]) {
      const res = await request.get(ep);
      expect(res.status()).toBe(401);
    }
  });
});
