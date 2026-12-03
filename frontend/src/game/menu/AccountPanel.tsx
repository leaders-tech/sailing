/*
Account box on the start screen: shows who is logged in (with a Log out button), or Log in / Sign up
forms. Playing as a guest needs no account; multiplayer and saved coins need one.
Edit this file to change the account forms. Copy a form here for another small start-screen form.
*/

import { useState, type FormEvent } from "react";
import { useAuth } from "../../app/auth";

export function AccountPanel() {
  const { user, loading, login, signup, logout } = useAuth();
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // A plain submit handler (not useActionState): this form stays on screen after logging in and
  // out again, and a still-open action from the first login would block the next submit.
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      if (mode === "signup") await signup(username, password);
      else await login(username, password);
      setPassword("");
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  };

  if (loading) return <p className="text-sm text-white/60">Checking your account...</p>;

  if (user) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-white/5 px-3 py-2 ring-1 ring-white/10" data-testid="account">
        <p className="text-sm">
          Signed in as <b className="text-sky-200">{user.username}</b>
        </p>
        <button type="button" onClick={() => void logout()} className="rounded-full bg-white/10 px-3 py-1 text-xs hover:bg-white/20">
          Log out
        </button>
      </div>
    );
  }

  const input =
    "w-full rounded-xl bg-slate-900/70 px-3 py-2 text-sm text-white ring-1 ring-white/15 placeholder:text-white/40 focus:outline-none focus:ring-sky-300";
  return (
    <div className="rounded-2xl bg-white/5 p-3 ring-1 ring-white/10" data-testid="account">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm text-white/80">Playing as a guest. Sign up to race other people and keep your coins.</p>
      </div>
      <div className="mt-2 flex gap-1 text-xs" role="tablist">
        {(["login", "signup"] as const).map((m) => (
          <button
            key={m}
            type="button"
            role="tab"
            aria-selected={mode === m}
            onClick={() => setMode(m)}
            className={`rounded-full px-3 py-1 ${mode === m ? "bg-sky-400/30 text-white" : "bg-white/5 text-white/70 hover:bg-white/10"}`}
          >
            {m === "login" ? "Log in" : "Sign up"}
          </button>
        ))}
      </div>
      <form onSubmit={(e) => void submit(e)} className="mt-2 grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
        <input
          className={input}
          placeholder="Username"
          aria-label="Username"
          autoComplete="username"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
        />
        <input
          className={input}
          placeholder={mode === "signup" ? "Password (8+ characters)" : "Password"}
          aria-label="Password"
          type="password"
          autoComplete={mode === "signup" ? "new-password" : "current-password"}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        <button
          type="submit"
          disabled={busy}
          className="rounded-xl bg-sky-400 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-sky-300 disabled:opacity-60"
        >
          {busy ? "Please wait..." : mode === "signup" ? "Create account" : "Log in"}
        </button>
      </form>
      {mode === "signup" ? <p className="mt-1.5 text-xs text-white/50">Username: 3-20 letters, digits, _ or -.</p> : null}
      {error ? (
        <p role="alert" className="mt-2 rounded-xl bg-rose-500/20 px-3 py-2 text-sm text-rose-200">
          {error}
        </p>
      ) : null}
    </div>
  );
}
