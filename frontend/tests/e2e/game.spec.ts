/*
This file checks that the sailing game page loads, starts, and responds to the keyboard:
the boat shop (every boat is free to pick, hull and sail colours), steering, autopilot, sail furling, the gennaker,
the wind mode, the underwater camera, capsize and righting (hold U), the map, and a race against bots.
Edit this file when the start screen, HUD, or game controls change.
Copy a test pattern here when you add another game mode or screen.
*/

import { expect, test } from "@playwright/test";

// The headless browser draws WebGL in software, so a smaller window keeps each frame quick.
test.use({ viewport: { width: 800, height: 500 } });

test("game starts and the boat sails", async ({ page }) => {
  test.setTimeout(420_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  // A guest who already won some races: the wallet lives in this browser.
  await page.addInitScript(() => {
    if (!localStorage.getItem("windward.wallet.v1")) localStorage.setItem("windward.wallet.v1", JSON.stringify({ coins: 800, owned: ["cruiser25"], selected: "cruiser25" }));
  });
  await page.goto("/");
  // The 3D engine is a large lazy chunk; the first dev-server load can take a while.
  await expect(page.getByRole("heading", { name: "Windward" })).toBeVisible({ timeout: 45_000 });
  // Boat shop: every boat is free, so the guest just picks the Racer 30 and keeps the coins.
  await page.getByRole("tab", { name: "Boat shop" }).click();
  await expect(page.getByTestId("coins")).toHaveText("800 coins");
  await expect(page.getByTestId("boat-cat20")).toContainText("Free");
  await page.getByTestId("boat-racer30").getByRole("button", { name: "Sail this boat" }).click();
  await expect(page.getByTestId("boat-racer30")).toContainText("Your boat");
  await expect(page.getByTestId("coins")).toHaveText("800 coins");
  // Colours: a navy hull and blue sails.
  await page.getByRole("button", { name: "Hull Navy" }).click();
  await page.getByRole("button", { name: "Sails Blue" }).click();
  // The choice is kept in the browser.
  await page.reload();
  await page.getByRole("tab", { name: "Boat shop" }).click();
  await expect(page.getByTestId("boat-racer30")).toContainText("Your boat");
  await expect(page.getByRole("button", { name: "Hull Navy" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "Sails Blue" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("Boat: Racer 30")).toBeVisible();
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

  // V switches the wind between steady and natural.
  await expect(page.getByRole("button", { name: "Wind steady (V)" })).toBeVisible();
  await page.keyboard.press("KeyV");
  await expect(page.getByRole("button", { name: "Wind natural (V)" })).toBeVisible();

  // The camera can dive under the water (dev builds expose the game as window.__windward).
  type Win = { __windward: { rig: { pitch: number }; boat: { capsized?: boolean } } };
  await page.evaluate(() => {
    (window as unknown as Win).__windward.rig.pitch = -0.6;
  });
  await expect(page.getByTestId("underwater")).toBeVisible({ timeout: 20_000 });
  await page.evaluate(() => {
    (window as unknown as Win).__windward.rig.pitch = 0.3;
  });
  await expect(page.getByTestId("underwater")).toBeHidden({ timeout: 20_000 });

  // After a capsize, holding U for a few seconds rights the boat.
  await page.evaluate(() => {
    (window as unknown as Win).__windward.boat.capsized = true;
  });
  await expect(page.getByTestId("capsized")).toBeVisible();
  await page.keyboard.down("KeyU");
  // Righting counts real seconds (not game time), so it takes about 3 s even when software WebGL
  // draws very few frames a second; the long timeout only covers a very busy machine.
  await expect(page.getByTestId("capsized")).toBeHidden({ timeout: 90_000 });
  await page.keyboard.up("KeyU");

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
