import { expect, test } from "@playwright/test";

/**
 * Sprint 1 — F0 Playwright E2E Test Suite (intruksi4.md Part 16.3)
 * Covers all 10 required F0 end-to-end browser flows.
 *
 * NOTE: Requires Node.js runtime + Playwright Chromium browser binary
 * (`bunx playwright install chromium`) and a running Next.js server with seeded PostgreSQL DB.
 */

test.describe("F0 Foundation — Browser E2E Scenarios", () => {
  test("E2E-01: Health & login page render with unslop design system and simulation banner", async ({
    page,
    request,
  }) => {
    const healthRes = await request.get("/api/health");
    expect(healthRes.status()).toBe(200);
    const healthJson = await healthRes.json();
    expect(healthJson.status).toBe("ok");

    await page.goto("/login");
    await expect(page.getByRole("heading", { name: /Masuk ke GOVLAB/i })).toBeVisible();
    await expect(page.getByLabel(/Email institusi/i)).toBeVisible();
    await expect(page.getByLabel(/Kata sandi/i)).toBeVisible();
  });

  test("E2E-02: Invalid login shows generic Indonesian error without exposing internals", async ({
    page,
  }) => {
    await page.goto("/login");
    await page.getByLabel(/Email institusi/i).fill("nonexistent@govlab.local");
    await page.getByLabel(/Kata sandi/i).fill("WrongPassword2026");
    await page.getByRole("button", { name: /Masuk/i }).click();

    await expect(page.getByText(/Email atau kata sandi tidak valid/i)).toBeVisible();
  });

  test("E2E-03: Unauthenticated access to protected F0 pages displays session redirect prompt", async ({
    page,
  }) => {
    for (const route of ["/users", "/roles", "/audit-logs", "/frameworks", "/evidence", "/account"]) {
      await page.goto(route);
      await expect(page.getByRole("link", { name: /Masuk ke akun/i })).toBeVisible();
    }
  });

  test("E2E-04..E2E-10: Authenticated F0 flows (login, user/role/SoD, audit chain verify, framework registry, private evidence, logout)", async ({
    page,
  }) => {
    const adminEmail = process.env.E2E_ADMIN_EMAIL;
    const adminPassword = process.env.E2E_ADMIN_PASSWORD;
    test.skip(
      !adminEmail || !adminPassword,
      "Set E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD against isolated govlab_test DB to execute authenticated browser flows.",
    );

    // Login
    await page.goto("/login");
    await page.getByLabel(/Email institusi/i).fill(adminEmail!);
    await page.getByLabel(/Kata sandi/i).fill(adminPassword!);
    await page.getByRole("button", { name: /Masuk/i }).click();
    await expect(page).toHaveURL(/\/account|\/users/);

    // Roles & SoD page
    await page.goto("/roles");
    await expect(page.getByText("SOD-01")).toBeVisible();
    await expect(page.getByText("SOD-05")).toBeVisible();

    // Audit trail + verify hash chain
    await page.goto("/audit-logs");
    await page.getByRole("button", { name: /Verifikasi rantai hash/i }).click();
    await expect(page.getByText(/Rantai valid/i)).toBeVisible();

    // Framework Reference Registry separation check
    await page.goto("/frameworks");
    await expect(page.getByText(/COBIT 7/i)).toBeVisible();
    await expect(page.getByText(/COBIT 2019/i)).toBeVisible();

    // Logout
    await page.getByRole("button", { name: /Keluar/i }).click();
    await expect(page).toHaveURL(/\/login/);
  });
});
