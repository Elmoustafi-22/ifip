import { test, expect } from "@playwright/test";

for (const source of ["link", "session"] as const) {
  test(`previous cohort ${source} returns to email verification`, async ({ page }) => {
    let starts = 0;
    const applicant = { id: "fixture", email: "applicant@example.invalid", currentStep: 3 };
    const registrationContext = { previousCohort: true, currentCohortName: "Current intake" };
    if (source === "session") {
      await page.addInitScript(() => localStorage.setItem("applicantToken", "old-fixture"));
    }
    await page.route("**/api/v1/**", async route => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      const headers = {
        "access-control-allow-origin": "http://127.0.0.1:39552",
        "access-control-allow-credentials": "true",
        "access-control-allow-methods": "GET, POST, PATCH, OPTIONS",
        "access-control-allow-headers": "authorization, content-type",
      };
      if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
      let data: unknown = {};
      if (path.endsWith("/applicants/resume")) data = { sessionToken: "old-fixture", applicant, registrationContext };
      else if (path.endsWith("/applicants/me")) data = { ...applicant, registrationContext };
      else if (path.endsWith("/cohort/registration-status")) data = { hasActiveCohort: true, isFull: false, cohortName: "Current intake" };
      else if (path.endsWith("/cohort/registration-notice")) data = null;
      else if (path.endsWith("/applicants/start")) { starts++; data = { message: "Code sent" }; }
      await route.fulfill({ status: 200, headers, json: data });
    });
    await page.goto(source === "link" ? "/apply?token=old-fixture" : "/apply");
    await expect(page.getByRole("heading", { name: "Start your current application" })).toBeVisible();
    await page.getByRole("button", { name: "Verify email for current cohort" }).click();
    await expect(page.getByLabel("Email address")).toHaveValue(applicant.email);
    expect(await page.evaluate(() => localStorage.getItem("applicantToken"))).toBeNull();
    await page.getByRole("button", { name: "Send code", exact: true }).click();
    await expect(page.getByLabel("Verification code")).toBeVisible();
    expect(starts).toBe(1);
  });
}
