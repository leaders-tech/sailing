/*
This file checks that the sailing game page loads, starts, and responds to the keyboard:
the yacht picker, steering, autopilot, sail furling, the gennaker, the map, and a race against bots.
Edit this file when the start screen, HUD, or game controls change.
Copy a test pattern here when you add another game mode or screen.
*/

import { expect, test } from "@playwright/test";

// The headless browser draws WebGL in software, so a smaller window keeps each frame quick.
test.use({ viewport: { width: 800, height: 500 } });

test("game starts and the boat sails", async ({ page }) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  // The 3D engine is a large lazy chunk; the first dev-server load can take a while.
  await expect(page.getByRole("heading", { name: "Windward" })).toBeVisible({ timeout: 45_000 });
  // Pick a yacht on the start screen.
  const racer = page.getByRole("button", { name: /Racer 30/ });
  await racer.click();
  await expect(racer).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Set sail" }).click();

  await expect(page.getByText("Speed", { exact: true })).toBeVisible();
  await expect(page.getByTestId("course-panel")).toContainText("Practice course");

  // Steering changes the rudder reading.
  await page.keyboard.down("KeyD");
  await expect(page.getByText(/Rudder [1-9]\d?° →/)).toBeVisible();
  await page.keyboard.up("KeyD");

  // Autopilot: K locks the heading, steering by hand turns it off.
  await page.keyboard.press("KeyK");
  await expect(page.getByRole("button", { name: /Autopilot \d{3}°/ })).toBeVisible();
  await page.keyboard.press("Period");
  await page.keyboard.down("KeyA");
  await expect(page.getByRole("button", { name: "Autopilot off (K)" })).toBeVisible();
  await page.keyboard.up("KeyA");

  // Sails: 2 starts furling the jib, 3 sets the gennaker from the bow.
  await page.keyboard.press("Digit2");
  await expect(page.getByText(/Furling…|Part furled/)).toBeVisible();
  await page.keyboard.press("Digit3");
  await expect(page.getByText("Setting…")).toBeVisible();
  await page.keyboard.press("Digit1");
  await expect(page.getByText("Lowering…")).toBeVisible();

  // Map opens with N, can place a mark, and closes again.
  await page.keyboard.press("KeyN");
  await expect(page.getByTestId("map-panel")).toBeVisible();
  await page.getByRole("button", { name: "Place marks" }).click();
  await page.getByTestId("map-canvas").click({ position: { x: 120, y: 120 } });
  await expect(page.getByRole("button", { name: "Sail my course (1)" })).toBeEnabled();
  await page.getByRole("button", { name: "Close (N)" }).click();
  await expect(page.getByTestId("map-panel")).toBeHidden();

  // G starts a race countdown.
  await page.keyboard.press("KeyG");
  await expect(page.getByText("Start gun in")).toBeVisible();
  await expect(page.getByTestId("course-panel")).toContainText("Race");
  // Three bots join: the standings list four boats, the player among them.
  const standings = page.getByTestId("standings");
  await expect(standings.locator("tr")).toHaveCount(4);
  await expect(standings).toContainText("You");
  await expect(standings).toContainText("Albatross");

  // The help panel opens and closes with H.
  await page.keyboard.press("KeyH");
  await expect(page.getByRole("heading", { name: "Controls" })).toBeVisible();
  await page.keyboard.press("KeyH");
  await expect(page.getByRole("heading", { name: "Controls" })).toBeHidden();

  expect(errors).toEqual([]);
});
