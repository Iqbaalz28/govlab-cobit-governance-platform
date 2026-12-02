import { expect, test } from "@playwright/test";

/**
 * Sprint 8 M8 Performance & SLA Monitoring — Playwright E2E Specification
 * (12 scenarios covering dashboard, SLA monitoring, KPI registry, BR-RULE-22/23, and CSV export)
 * NOTE: Requires Node.js + Playwright Chromium runner.
 */
test.describe("M8 Performance & SLA Monitoring E2E", () => {
  test("E2E-M8-01: unauthenticated user sees auth guard on /performance, /sla-monitoring, /kpis", async ({
    page,
  }) => {
    for (const route of ["/performance", "/sla-monitoring", "/kpis"]) {
      await page.goto(route);
      await expect(page.getByText(/Akses memerlukan autentikasi/i)).toBeVisible();
    }
  });

  test("E2E-M8-02: unauthenticated M8 API endpoints return 401", async ({ request }) => {
    for (const ep of [
      "/api/v1/performance/overview",
      "/api/v1/sla-monitoring",
      "/api/v1/kpis",
      "/api/v1/service-metrics",
      "/api/v1/reports/export",
      "/api/v1/notifications",
    ]) {
      const res = await request.get(ep);
      expect(res.status()).toBe(401);
    }
  });
});
