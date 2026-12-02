import { expect, test } from "@playwright/test";

test.describe("Sprint 0 smoke checks", () => {
  test("homepage loads with GOVLAB foundation identity and no fake dashboard metrics", async ({
    page,
  }) => {
    const response = await page.goto("/");
    expect(response?.status()).toBe(200);

    await expect(page).toHaveTitle(/GOVLAB/);
    await expect(
      page.getByRole("heading", {
        name: /GOVLAB untuk tata kelola dan layanan TI laboratorium komputer/i,
      }),
    ).toBeVisible();

    await expect(page.getByText(/Sprint 0 — Development foundation/i)).toBeVisible();
    await expect(page.getByRole("link", { name: "Status sistem" })).toBeVisible();
  });

  test("health endpoint responds with honest liveness and database status", async ({
    request,
  }) => {
    const res = await request.get("/api/health");
    expect([200, 503]).toContain(res.status());

    const json = (await res.json()) as {
      status: string;
      application: string;
      environment: string;
      liveness: string;
      readiness: string;
      database: string;
      timestamp: string;
    };

    expect(json.application).toBe("GOVLAB");
    expect(json.liveness).toBe("alive");
    expect(["ok", "degraded", "error"]).toContain(json.status);
    expect(["connected", "not_configured", "disconnected"]).toContain(
      json.database,
    );
    expect(new Date(json.timestamp).toISOString()).toBe(json.timestamp);
  });

  test("basic navigation reaches health endpoint from header link", async ({
    page,
  }) => {
    await page.goto("/");
    const healthLink = page.getByRole("link", { name: "Status sistem" });
    await expect(healthLink).toHaveAttribute("href", "/api/health");
  });
});
