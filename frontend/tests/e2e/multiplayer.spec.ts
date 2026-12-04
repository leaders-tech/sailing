/*
This file checks accounts and multiplayer from the game start screen: sign up, log out, log in,
and two players (two separate browsers) meeting in one race room (joined by its name from the
lobby list), seeing each other's chosen colours, racing with a bot, and the host's reset button.
Edit this file when the account box, lobby, or room flow changes.
Copy a test pattern here when you add another multiplayer flow.
*/

import { expect as baseExpect, test, type Page } from "@playwright/test";

// The headless browser draws WebGL in software, so a smaller window keeps each frame quick.
test.use({ viewport: { width: 800, height: 500 } });

const PASSWORD = "sailing-pass-1";
// Several WebGL pages share one CPU in these tests, so give every check more time.
const expect = baseExpect.configure({ timeout: 30_000 });

async function openGame(page: Page) {
  await page.goto("/");
  // The 3D engine is a large lazy chunk; the first dev-server load can take a while.
  await expect(page.getByRole("heading", { name: "Windward" })).toBeVisible({ timeout: 45_000 });
}

async function signUp(page: Page, name: string) {
  await page.getByRole("tab", { name: "Sign up" }).click();
  await page.getByLabel("Username").fill(name);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText(`Signed in as ${name}`)).toBeVisible();
}

test("a player signs up, logs out, and logs back in from the start screen", async ({ page }) => {
  // Every click waits for animation frames, and software WebGL draws them slowly.
  test.setTimeout(300_000);
  const name = `sailor${Date.now().toString(36).slice(-6)}`;
  await openGame(page);
  await expect(page.getByText("Playing as a guest")).toBeVisible();

  await signUp(page, name);
  // A new account owns the free starter boat and has no coins yet.
  await page.getByRole("tab", { name: "Boat shop" }).click();
  await expect(page.getByTestId("coins")).toHaveText("0 coins");
  await expect(page.getByTestId("boat-cruiser25")).toContainText("Your boat");

  // The same name cannot be taken twice.
  await page.getByRole("button", { name: "Log out" }).click();
  await signUpExpectingError(page, name);

  await page.getByRole("tab", { name: "Log in" }).click();
  await page.getByLabel("Username").fill(name);
  await page.getByLabel("Password").fill("wrong-password");
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByRole("alert")).toContainText("Wrong username or password");
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByText(`Signed in as ${name}`)).toBeVisible();
});

async function signUpExpectingError(page: Page, name: string) {
  await page.getByRole("tab", { name: "Sign up" }).click();
  await page.getByLabel("Username").fill(name);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("alert")).toContainText("taken");
}

test("two players meet in a race room and start a race together", async ({ browser }) => {
  // Two software-WebGL pages, a bot and more steps: this flow needs extra time on a busy machine.
  test.setTimeout(600_000);
  const stamp = Date.now().toString(36).slice(-5);
  // Two separate browsers, so each has its own login cookies.
  const hostContext = await browser.newContext({ viewport: { width: 800, height: 500 } });
  const guestContext = await browser.newContext({ viewport: { width: 800, height: 500 } });
  const host = await hostContext.newPage();
  const guest = await guestContext.newPage();
  const errors: string[] = [];
  for (const p of [host, guest]) p.on("pageerror", (e) => errors.push(e.message));

  await openGame(host);
  await signUp(host, `host${stamp}`);
  await host.getByRole("tab", { name: "Multiplayer" }).click();
  await expect(host.getByText("Server: connected")).toBeVisible({ timeout: 30_000 });
  await host.getByLabel("Room name", { exact: true }).fill(`Regatta ${stamp}`);
  await host.getByLabel("Room type").selectOption("race");
  await host.getByRole("button", { name: "Create room" }).click();
  const hostPanel = host.getByTestId("room-panel");
  await expect(hostPanel).toContainText(`Regatta ${stamp}`, { timeout: 30_000 });
  const code = (await hostPanel.getByTitle("Share this code (or the room name) with friends").innerText()).trim();
  expect(code).toMatch(/^[A-Z]{5}$/);
  // The host adds a bot to the race.
  await hostPanel.getByRole("button", { name: "Add bot" }).click();
  await expect(hostPanel.getByRole("alert")).toHaveCount(0);
  await expect(hostPanel.getByTestId("room-bots")).toContainText("Albatross", { timeout: 30_000 });

  await openGame(guest);
  await signUp(guest, `guest${stamp}`);
  // The guest paints the hull red; the host will see it.
  await guest.getByRole("tab", { name: "Boat shop" }).click();
  await guest.getByRole("button", { name: "Hull Red" }).click();
  await expect(guest.getByRole("button", { name: "Hull Red" })).toHaveAttribute("aria-pressed", "true");
  await guest.getByRole("tab", { name: "Multiplayer" }).click();
  // The lobby lists the room; join it by its name (any letter case).
  await expect(guest.getByTestId("lobby")).toContainText(`Regatta ${stamp}`, { timeout: 30_000 });
  await expect(guest.getByTestId("lobby")).toContainText("+ 1 bots");
  await guest.getByLabel("Room name or code").fill(`regatta ${stamp}`.toUpperCase());
  await guest.getByRole("button", { name: "Join room" }).click();
  const guestPanel = guest.getByTestId("room-panel");
  await expect(guestPanel).toContainText(`host${stamp}`, { timeout: 30_000 });
  await expect(guestPanel).toContainText("Waiting for the host");
  await expect(hostPanel.getByTestId("room-players")).toContainText(`guest${stamp}`);

  // Each player sees the other's boat on the water, in the colour that player chose.
  type Win = { __windward: { remote: { size: number; list(): { color: string }[] } } };
  await expect.poll(() => host.evaluate(() => (window as unknown as Win).__windward.remote.size), { timeout: 30_000 }).toBe(1);
  await expect.poll(() => host.evaluate(() => (window as unknown as Win).__windward.remote.list()[0]?.color), { timeout: 30_000 }).toBe("#c23b3b");

  // Only the host can start the race; the guest gets the same countdown.
  await expect(guestPanel.getByRole("button", { name: "Start race" })).toHaveCount(0);
  await hostPanel.getByRole("button", { name: "Start race" }).click();
  await expect(guest.getByText("Start gun in")).toBeVisible({ timeout: 30_000 });
  // Host, guest and the host's bot are all in the standings.
  await expect(guest.getByTestId("standings").locator("tr")).toHaveCount(3, { timeout: 30_000 });
  await expect(guest.getByTestId("standings")).toContainText(`host${stamp}`);
  await expect(guest.getByTestId("standings")).toContainText("Albatross");
  await expect(host.getByTestId("standings")).toContainText("Albatross");

  // The host sends the guest back to the start line.
  await hostPanel.getByRole("button", { name: `Reset guest${stamp} to the start` }).click();
  await expect(guest.getByTestId("game-message")).toContainText("sent you back to the start", { timeout: 30_000 });

  // The guest leaves: the host sees them go.
  await guestPanel.getByRole("button", { name: "Leave room" }).click();
  await expect(hostPanel.getByTestId("room-players")).not.toContainText(`guest${stamp}`, { timeout: 30_000 });

  expect(errors).toEqual([]);
  await hostContext.close();
  await guestContext.close();
});
