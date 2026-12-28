import { test, expect } from "@playwright/test";

test("admin previews and confirms a cohort transfer without sending invitations", async ({ page }) => {
  const cohorts = [
    { _id: "111111111111111111111111", name: "Previous", status: "completed" },
    { _id: "222222222222222222222222", name: "Current", status: "active" },
  ];
  let transfers = 0;
  await page.addInitScript(() => localStorage.setItem("accessToken", "fixture-token"));
  await page.route("**/api/v1/**", async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace("/api/v1", "");
    const headers = {
      "access-control-allow-origin": "http://127.0.0.1:39550",
      "access-control-allow-credentials": "true",
      "access-control-allow-methods": "GET, POST, OPTIONS",
      "access-control-allow-headers": "authorization, content-type",
    };
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    let data: unknown = {};
    if (path === "/applications/me") data = { role: "admin", fullName: "Test Admin" };
    else if (path === "/admin/cohorts") data = cohorts;
    else if (path === "/notifications") data = [];
    else if (path === "/admin/task-rewards/summary") data = { summary: [] };
    else if (path === "/admin/cohort-transfers/preview") {
      expect(request.postDataJSON()).toEqual({ sourceCohortId: cohorts[0]._id, destinationCohortId: cohorts[1]._id });
      data = { sourceName: "Previous", destinationName: "Current", eligible: 2, skipped: 1, occupied: 4, capacity: 10, fits: true, fingerprint: "fixture" };
    } else if (path === "/admin/cohort-transfers" && request.method() === "POST") {
      expect(request.postDataJSON().fingerprint).toBe("fixture");
      transfers++;
      data = { moved: 2, skipped: 1 };
    } else if (path === "/admin/cohort-transfers") data = [];
    await route.fulfill({ status: 200, headers, json: data });
  });
  await page.goto("/admin");
  await page.getByRole("button", { name: "Move participants" }).click();
  const dialog = page.getByRole("dialog", { name: "Move cohort participants" });
  await dialog.getByLabel("Source cohort").selectOption(cohorts[0]._id);
  await dialog.getByLabel("Destination cohort").selectOption(cohorts[1]._id);
  await dialog.getByRole("button", { name: "Preview transfer" }).click();
  await expect(dialog.getByText("2 eligible · 1 skipped")).toBeVisible();
  await dialog.getByRole("button", { name: "Confirm transfer" }).click();
  await expect(dialog.getByRole("status")).toContainText("Transferred 2 participants");
  expect(transfers).toBe(1);
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).not.toBeVisible();
});
