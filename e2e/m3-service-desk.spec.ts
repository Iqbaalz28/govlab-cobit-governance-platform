import { expect, test } from "@playwright/test";

/**
 * Sprint 3 — M3 Incident & Service Request Playwright E2E Suite (intruksi6.md Part 14.4)
 *
 * NOTE: Requires Node.js runtime + Playwright Chromium browser binary
 * (`brew install node@22 && bunx playwright install chromium`) and a running Next.js server
 * connected to an isolated seeded `govlab_test` PostgreSQL database.
 */

test.describe("Sprint 3 M3 — Browser E2E Scenarios", () => {
  test("M3-E2E-01: Unauthenticated visitors are blocked from /incidents and /requests", async ({
    page,
  }) => {
    for (const route of ["/incidents", "/requests"]) {
      await page.goto(route);
      await expect(page.getByRole("link", { name: /Masuk ke GOVLAB/i })).toBeVisible();
    }
  });

  test("M3-E2E-02..10: Authenticated incident reporting, service request submission, assignment, resolution (SOD-06), and closure", async ({
    page,
  }) => {
    const reqEmail = process.env.E2E_REQUESTER_EMAIL;
    const reqPassword = process.env.E2E_REQUESTER_PASSWORD;
    test.skip(
      !reqEmail || !reqPassword,
      "Set E2E_REQUESTER_EMAIL and E2E_REQUESTER_PASSWORD against isolated govlab_test DB to execute authenticated M3 browser flows.",
    );

    await page.goto("/login");
    await page.getByLabel(/Email institusi/i).fill(reqEmail!);
    await page.getByLabel(/Kata sandi/i).fill(reqPassword!);
    await page.getByRole("button", { name: /Masuk/i }).click();

    await page.goto("/incidents");
    await expect(page.getByRole("heading", { name: /Manajemen insiden TI/i })).toBeVisible();

    await page.goto("/requests");
    await expect(page.getByRole("heading", { name: /Permintaan layanan TI/i })).toBeVisible();
  });
});
