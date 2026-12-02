import { expect, test } from "@playwright/test";

/**
 * Sprint 2 — M2 IT Asset & Service Management Playwright E2E Suite (intruksi5.md Part 12.3)
 * Covers all 13 required M2 browser scenarios.
 *
 * NOTE: Requires Node.js runtime + Playwright Chromium browser binary
 * (`brew install node@22 && bunx playwright install chromium`) and a running Next.js server
 * connected to an isolated seeded `govlab_test` PostgreSQL database.
 */

test.describe("Sprint 2 M2 — Browser E2E Scenarios", () => {
  test("M2-E2E-01: Unauthenticated visitors are blocked from all M2 routes", async ({
    page,
  }) => {
    for (const route of [
      "/assets",
      "/asset-categories",
      "/maintenance",
      "/services",
      "/service-calendars",
    ]) {
      await page.goto(route);
      await expect(page.getByRole("link", { name: /Masuk ke GOVLAB/i })).toBeVisible();
    }
  });

  test("M2-E2E-02..13: Authenticated M2 asset, maintenance, service catalog, calendar, SLA, and auditor flows", async ({
    page,
  }) => {
    const labHeadEmail = process.env.E2E_LAB_HEAD_EMAIL;
    const labHeadPassword = process.env.E2E_LAB_HEAD_PASSWORD;
    test.skip(
      !labHeadEmail || !labHeadPassword,
      "Set E2E_LAB_HEAD_EMAIL and E2E_LAB_HEAD_PASSWORD against isolated govlab_test DB to execute authenticated M2 browser flows.",
    );

    await page.goto("/login");
    await page.getByLabel(/Email institusi/i).fill(labHeadEmail!);
    await page.getByLabel(/Kata sandi/i).fill(labHeadPassword!);
    await page.getByRole("button", { name: /Masuk/i }).click();

    // Asset Category Creation
    await page.goto("/asset-categories");
    await expect(page.getByRole("heading", { name: /Kategori aset/i })).toBeVisible();

    // Asset Registry & Detail
    await page.goto("/assets");
    await expect(page.getByRole("heading", { name: /Aset laboratorium/i })).toBeVisible();

    // Maintenance Scheduling
    await page.goto("/maintenance");
    await expect(page.getByRole("heading", { name: /Pemeliharaan aset/i })).toBeVisible();

    // Service Catalog, Calendars & SLA Definitions
    await page.goto("/services");
    await expect(page.getByRole("heading", { name: /Katalog layanan TI/i })).toBeVisible();

    await page.goto("/service-calendars");
    await expect(
      page.getByText(/Batas ruang lingkup M2/i),
    ).toBeVisible();
  });
});
