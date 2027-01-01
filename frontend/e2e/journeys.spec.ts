import { expect, type Page, test } from "@playwright/test";

const PASSWORD = "test-only-passphrase"; // matches backend/tests/conftest.py; exists only in the throwaway database

async function signIn(page: Page, name: string, path = "/") {
  await page.goto(path);
  await page.getByLabel("Username").fill(`${name}@demo.example.com`);
  await page.getByLabel(/^Password/).fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("button", { name: /Account menu/ })).toBeVisible();
}

async function openPatient(page: Page, mrn: string) {
  await page.goto("/patients");
  await page.getByLabel("Filter by name, number or diagnosis").fill(mrn);
  await expect(page.getByRole("row")).toHaveCount(2);
  await page.getByRole("row").nth(1).getByRole("link").first().click();
  await expect(page.getByRole("button", { name: "Run assessment" })).toBeVisible();
}

test("record vital signs, assess, summarise, review and download", async ({ page }) => {
  await signIn(page, "admin");
  await openPatient(page, "SYN-1003");
  await page.getByRole("button", { name: "Record vitals" }).click();
  const dialog = page.getByRole("dialog");
  const values = {
    "Heart rate": "134",
    "Respiratory rate": "31",
    "Systolic pressure": "86",
    "Diastolic pressure": "50",
    "Oxygen saturation": "88",
    Temperature: "39.2",
  };
  for (const [label, value] of Object.entries(values)) await dialog.getByLabel(label).fill(value);
  await dialog.getByLabel("On supplemental oxygen").check();
  await dialog.getByRole("button", { name: "Record vital signs" }).click();
  await expect(dialog).toBeHidden();

  await page.getByRole("button", { name: "Run assessment" }).click();
  await expect(page.getByText("predicted probability")).toBeVisible();
  await expect(page.getByText("Higher priority")).toBeVisible();
  const probability = await page.getByRole("img", { name: /Predicted probability \d/ }).getAttribute("aria-label");

  await page.getByRole("button", { name: "Write summary" }).click();
  await expect(page.getByText("No language model wrote this.", { exact: false })).toBeVisible();
  await expect(page.getByRole("link", { name: "Source 1" }).first()).toBeVisible();

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "PDF report" }).click();
  expect((await download).suggestedFilename()).toMatch(/\.pdf$/);

  await page.getByLabel("I disagree with this risk category").check();
  await page.getByLabel(/Clinical note/).fill("Readings taken during physiotherapy");
  await page.getByRole("button", { name: "Save review" }).click();
  await expect(page.getByText("Clinician disagreed", { exact: true })).toBeVisible();
  await expect(page.getByText("Reviewed an assessment: clinician disagreed")).toBeVisible();
  await page.reload();
  await expect(page.getByText("Clinician disagreed", { exact: true })).toBeVisible();
  await expect(page.getByRole("img", { name: probability! })).toBeVisible();
});

test("ask about a record: cited answer, honest refusal", async ({ page }) => {
  await signIn(page, "admin");
  await openPatient(page, "SYN-1004");
  await page.getByRole("link", { name: "Ask Copilot" }).click();
  await page.getByRole("button", { name: "Identify important abnormal laboratory results" }).click();
  await expect(page.getByRole("heading", { name: "Identify important abnormal laboratory results" })).toBeVisible();
  await page.getByLabel(/Question about/).fill("Are there inconsistencies in the record?");
  await page.keyboard.press("Enter");
  await expect(page.getByText(/penicillin/i).first()).toBeVisible();
  await expect(page.getByRole("link", { name: "Source 1" }).first()).toBeVisible();
  await page.getByLabel(/Question about/).fill("What is the capital of France?");
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  await expect(page.getByText("do not establish an answer").first()).toBeVisible();
  // The conversation is kept, and a citation opens its place in the record.
  await page.reload();
  await expect(page.getByRole("article")).toHaveCount(3);
  await page.getByRole("article").first().getByRole("link", { name: "Open in record" }).first().click();
  await expect(page.getByRole("tab", { name: "Laboratory" })).toHaveAttribute("aria-selected", "true");
});

test("upload a report and confirm a result into the record", async ({ page }) => {
  await signIn(page, "admin");
  await openPatient(page, "SYN-1005");
  await page.getByRole("tab", { name: /documents/ }).click();
  await page.getByRole("button", { name: /Upload/ }).click();
  const dialog = page.getByRole("dialog");
  await dialog.locator("input[type=file]").setInputFiles({ name: "notes.exe", mimeType: "text/plain", buffer: Buffer.from("x") });
  await expect(dialog.getByText("Choose a PDF, TXT, CSV or JSON file")).toBeVisible();
  await dialog
    .locator("input[type=file]")
    .setInputFiles({ name: "bloods.csv", mimeType: "text/csv", buffer: Buffer.from("Test,Value,Unit\nPotassium,6.9,mmol/L\n") });
  await dialog.getByLabel("Document date").fill(new Date().toLocaleDateString("en-CA"));
  await dialog.getByRole("button", { name: "Upload document" }).click();
  await expect(dialog).toBeHidden();
  await page
    .getByRole("tabpanel")
    .getByRole("button", { name: /^bloods/ })
    .click();
  await page.getByRole("button", { name: /^Confirm .*6\.9/ }).click();
  await expect(page.getByText(/added to record/)).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("tab", { name: "Laboratory" }).click();
  await page.getByRole("button", { name: "Table" }).click();
  await expect(
    page
      .getByRole("region", { name: /laborator/i })
      .getByRole("row", { name: /^Potassium/ })
      .getByRole("cell", { name: /^6\.9 above range/ }),
  ).toBeVisible();
});

test("roles limit pages, reload keeps the session and sign-out ends it", async ({ page }) => {
  await signIn(page, "analyst");
  await expect(page.getByRole("link", { name: "Patient Registry" })).toHaveCount(0);
  await page.goto("/patients");
  await expect(page.getByText("You do not have access to this page")).toBeVisible();
  await page.getByRole("button", { name: /Account menu/ }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await page.goto("/analytics");
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
});

test("find a patient by keyboard, sort the registry and use the phone menu", async ({ page }) => {
  await signIn(page, "admin");
  await page.keyboard.press("Control+k");
  await page.getByRole("combobox", { name: "Search patients and pages" }).fill("SYN-1006");
  await expect(page.getByRole("option", { name: /SYN-1006/ })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/patients\/[0-9a-f-]{36}/);
  await expect(page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("link", { name: "Patient Registry" })).toBeVisible();

  await page.goto("/patients");
  await expect(page.getByRole("columnheader", { name: "Risk within 48 h" })).toHaveAttribute("aria-sort", "descending");
  await page.getByRole("button", { name: "Patient", exact: true }).click();
  await expect(page.getByRole("columnheader", { name: "Patient" })).toHaveAttribute("aria-sort", "ascending");
  await page
    .getByRole("button", { name: /^Actions for/ })
    .first()
    .click();
  await page.getByRole("menuitem", { name: "Open clinical workspace" }).click();
  await expect(page.getByRole("button", { name: "Run assessment" })).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Open menu" }).click();
  await page.getByRole("dialog").getByRole("link", { name: "Clinical Analytics" }).click();
  await expect(page.getByRole("heading", { name: "Clinical Analytics", level: 1 })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("the admin account signs in by username, filters, acknowledges and manages users", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Username").fill("admin");
  await page.getByLabel(/^Password/).fill("not-the-password");
  await page.getByRole("button", { name: "Show characters" }).click();
  await expect(page.getByLabel(/^Password/)).toHaveAttribute("type", "text");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("alert")).toContainText("Username or password is incorrect");
  await page.getByLabel(/^Password/).fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: "Clinical Risk Overview" })).toBeVisible();

  const acknowledge = page
    .getByRole("main")
    .getByRole("button", { name: /^Acknowledge alert for/ })
    .first();
  const label = (await acknowledge.getAttribute("aria-label"))!;
  const same = page.getByRole("main").getByRole("button", { name: label });
  const before = await same.count();
  await acknowledge.click();
  await expect(same).toHaveCount(before - 1);

  await page.getByRole("link", { name: "Patient Registry" }).click();
  const rows = page.getByRole("row");
  await expect(rows.nth(1)).toBeVisible();
  const diagnosis = page.getByLabel("Primary diagnosis");
  const name = (await diagnosis.locator("option").nth(1).textContent())!;
  await diagnosis.selectOption(name);
  await expect(page).toHaveURL(/diagnosis=/);
  await expect(rows.nth(1)).toContainText(name);
  await page.getByRole("button", { name: /^High risk/ }).click();
  await expect(page).toHaveURL(/category=high/);

  await page.getByRole("link", { name: "User Management" }).click();
  await page.getByRole("button", { name: "Add user" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Full name").fill("Dr Noor Example");
  await dialog.getByLabel("Email").fill("noor@demo.example.com");
  await dialog.getByLabel("Username").fill("noor");
  await dialog.getByLabel("First password").fill("a-long-first-password");
  await dialog.getByRole("button", { name: "Add user" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("row", { name: /Dr Noor Example/ })).toContainText("noor");

  await page.getByRole("link", { name: "Audit Logs" }).click();
  await page.getByLabel("Action").selectOption({ label: "Added a user" });
  await expect(rows).toHaveCount(2);

  await page.getByRole("link", { name: "System Settings" }).click();
  await expect(page.getByRole("row", { name: /^Database/ })).toContainText("Working");
  await page.getByRole("link", { name: "Clinical Analytics" }).click();
  await page.getByLabel("Period").selectOption({ label: "Last 7 days" });
  const csv = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export assessments (CSV)" }).click();
  expect((await csv).suggestedFilename()).toBe("assessments-synthetic.csv");

  await page.getByRole("button", { name: /Account menu/ }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await page.getByLabel("Username").fill("noor");
  await page.getByLabel(/^Password/).fill("a-long-first-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("button", { name: "Account menu for Dr Noor Example" })).toBeVisible();
});

for (const [name, width] of [
  ["phone", 390],
  ["tablet", 768],
  ["laptop", 1366],
  ["desktop", 1440],
] as const)
  test(`every page fits a ${name} and logs no errors`, async ({ page }) => {
    const errors: string[] = [];
    const titles = new Set<string>();
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => m.type() === "error" && !m.text().includes("401") && errors.push(m.text()));
    await page.setViewportSize({ width, height: 844 });
    await signIn(page, "admin");
    await page.goto("/patients");
    const patient = await page.getByRole("row").getByRole("link").first().getAttribute("href");
    const patientName = await page.getByRole("row").getByRole("link").first().innerText();
    const sections: Record<string, string> = {
      "/": "Clinical Dashboard",
      "/patients": "Patient Registry",
      "/assess": "Risk Assessment",
      "/copilot": "Clinical AI Copilot",
      "/analytics": "Clinical Analytics",
      "/models": "AI Model Intelligence",
      "/users": "User Management",
      "/audit": "Audit Logs",
      "/settings": "System Settings",
    };
    const tabs = ["overview", "vitals", "labs", "medications", "history", "documents", "assessments"].map((t) => `${patient}?tab=${t}`);
    const models = ["overview", "performance", "thresholds", "drivers", "groups", "comparison", "data", "history"].map((t) => `/models?tab=${t}`);
    const id = patient!.split("/").at(-1);
    for (const path of [
      "/",
      "/patients",
      ...tabs,
      "/assess",
      `/assess?patient=${id}`,
      "/copilot",
      `/copilot?patient=${id}`,
      "/analytics",
      ...models,
      "/users",
      "/audit",
      "/settings",
    ]) {
      // Moves inside the app, as a link does. Reloading the whole app for each page would test the same thing slower.
      await page.evaluate((to) => {
        history.pushState({}, "", to);
        dispatchEvent(new PopStateEvent("popstate"));
      }, path);
      // A lazy route can still show the previous heading until React commits the new view.
      await expect(page).toHaveTitle(`${sections[path.split("?")[0]!] ?? patientName} | Meridian Clinical Risk`);
      await expect(page.locator("main h1").first()).toBeVisible();
      await expect(page.locator("main .animate-pulse")).toHaveCount(0);
      await page.evaluate(() => new Promise(requestAnimationFrame));
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), path).toBeLessThanOrEqual(0);
      titles.add(await page.title());
    }
    // Proves that the page really changed: nine sections and one patient.
    expect(titles.size, [...titles].join(", ")).toBe(10);
    expect(errors).toEqual([]);
  });

test("open contributing observations, then review the selected report", async ({ page }) => {
  await signIn(page, "admin");
  const queue = page.getByRole("region", { name: "Priority clinical review queue" });
  const factors = queue.getByRole("button", { name: /^Risk factors for/ }).first();
  await factors.click();
  await expect(factors).toHaveAttribute("aria-expanded", "true");
  await expect(queue.getByText("Observations raising the estimate").first()).toBeVisible();
  const report = queue.getByRole("link", { name: /^Open assessment for/ }).first();
  const target = await report.getAttribute("href");
  await report.click();
  await expect(page).toHaveURL(target!);
  await expect(page.getByText("predicted probability")).toBeVisible();
});

test("browse patient pages and prepare an editable Copilot question", async ({ page }) => {
  await signIn(page, "admin", "/copilot");
  await page.getByLabel("Patient order").selectOption("name");
  await page.getByRole("button", { name: "Next patients" }).click();
  await expect(page.getByText(/^16–/)).toBeVisible();
  const draft = "Identify changes in the patient's condition";
  await page.getByRole("button", { name: draft }).click();
  await page.getByLabel("Find a patient").fill("SYN-1007");
  await expect(page.getByText(/^1–1 of 1 patient/)).toBeVisible();
  await page.getByRole("button", { name: /SYN-1007/ }).click();
  await expect(page.getByLabel(/Question about/)).toHaveValue(draft);
  await expect(page.getByRole("article")).toHaveCount(0);
  await page.getByRole("button", { name: "Change patient" }).click();
  await page.getByLabel("Find a patient").fill("SYN-1008");
  await page.getByRole("button", { name: /SYN-1008/ }).click();
  await expect(page.getByLabel(/Question about/)).toHaveValue("");
});

test("filter accounts by role and search, and clear an empty result", async ({ page }) => {
  await signIn(page, "admin", "/users");
  await page.getByLabel("Filter by role").selectOption("clinician");
  await page.getByLabel("Search user accounts").fill("haddad");
  await expect(page.getByRole("row")).toHaveCount(2);
  await page.getByLabel("Filter by role").selectOption("analyst");
  await expect(page.getByText("No matching accounts")).toBeVisible();
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(page.getByRole("row", { name: /Morgan Ellery/ })).toBeVisible();
});

test("registry context, explicit selection and archived estimates", async ({ page }) => {
  await signIn(page, "admin", "/patients?status=discharged&sort=name&order=asc");
  const add = page.getByRole("button", { name: "Add patient" });
  await add.press("Enter");
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(add).toBeFocused();
  const row = page.getByRole("row").filter({ hasText: "Historical" }).first();
  await expect(row).toBeVisible();
  await row.getByRole("link", { name: /Open record for/ }).click();
  await page.getByRole("tab", { name: "Laboratory" }).click();
  await page.getByRole("link", { name: "Patient Registry", exact: true }).last().click();
  await expect(page).toHaveURL(/status=discharged&sort=name&order=asc/);
  const writes: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && /\/(assessments|review|acknowledge)$/.test(r.url())) writes.push(r.url());
  });
  await row.getByRole("button", { name: /Actions for/ }).click();
  await page.getByRole("menuitem", { name: "Assess risk" }).click();
  await expect(page.getByText("Historical prediction")).toBeVisible();
  await expect(page.getByRole("button", { name: "Run assessment" })).toBeVisible();
  expect(writes).toEqual([]);
});
