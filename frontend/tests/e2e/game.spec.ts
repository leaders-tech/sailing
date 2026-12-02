/*
This file checks that the sailing game page loads, starts, and responds to the keyboard.
Edit this file when the start screen, HUD, or game controls change.
Copy a test pattern here when you add another game mode or screen.
*/

import { expect, test } from "@playwright/test";

test("game starts and the boat sails", async ({ page }) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  // The 3D engine is a large lazy chunk; the first dev-server load can take a while.
  await expect(page.getByRole("heading", { name: "Windward" })).toBeVisible({ timeout: 45_000 });
  await page.getByRole("button", { name: "Set sail" }).click();

  await expect(page.getByText("Speed", { exact: true })).toBeVisible();
  await expect(page.getByText("Training course")).toBeVisible();

  // Steering changes the rudder reading.
  await page.keyboard.down("KeyD");
  await expect(page.getByText(/Rudder [1-9]\d?° →/)).toBeVisible();
  await page.keyboard.up("KeyD");

  // The help panel opens and closes with H.
  await page.keyboard.press("KeyH");
  await expect(page.getByRole("heading", { name: "Controls" })).toBeVisible();
  await page.keyboard.press("KeyH");
  await expect(page.getByRole("heading", { name: "Controls" })).toBeHidden();

  expect(errors).toEqual([]);
});
