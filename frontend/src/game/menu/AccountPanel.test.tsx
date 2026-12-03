/*
Unit tests for the start-screen account box: sign up as a guest, show errors, and log out.
Edit this file when the account box changes. Copy it for another form on the start screen.
*/

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AuthContext } from "../../app/auth";
import { AccountPanel } from "./AccountPanel";

const user = { id: 3, username: "anna", is_admin: false, created_at: "", updated_at: "" };

function renderPanel(value: Partial<React.ContextType<typeof AuthContext>> = {}) {
  const auth = { user: null, loading: false, login: vi.fn(), signup: vi.fn().mockResolvedValue(undefined), logout: vi.fn(), ...value };
  render(
    <AuthContext.Provider value={auth}>
      <AccountPanel />
    </AuthContext.Provider>,
  );
  return auth;
}

describe("AccountPanel", () => {
  it("signs up a guest with the typed name and password", async () => {
    const auth = renderPanel();
    fireEvent.click(screen.getByRole("tab", { name: "Sign up" }));
    fireEvent.change(screen.getByLabelText("Username"), { target: { value: "anna" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "sailing123" } });
    fireEvent.click(screen.getByRole("button", { name: "Create account" }));
    await waitFor(() => expect(auth.signup).toHaveBeenCalledWith("anna", "sailing123"));
  });

  it("shows the server's error and keeps what was typed", async () => {
    renderPanel({ login: vi.fn().mockRejectedValue(new Error("Wrong username or password.")) });
    fireEvent.change(screen.getByLabelText("Username"), { target: { value: "anna" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "nope" } });
    fireEvent.click(screen.getByRole("button", { name: "Log in" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Wrong username or password.");
    expect(screen.getByLabelText("Username")).toHaveValue("anna");
  });

  it("shows who is logged in with a log out button", () => {
    const auth = renderPanel({ user });
    expect(screen.getByText("anna")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Log out" }));
    expect(auth.logout).toHaveBeenCalled();
  });
});
