// Settings → API keys → Claude Code. Shows whether Claude Code is installed
// and signed in, and signs it in without a terminal: the server runs Claude
// Code's own sign-in and relays its link; the user approves it in the browser
// and pastes the code back here. Claude Code keeps the login; Vault never
// sees it.

import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, ExternalLink, LogIn, LogOut, Terminal, XCircle } from "lucide-react";
import type { ClaudeCodeSignIn } from "../../../shared/connections";
import { readJson, sendJson } from "../../lib/api";

interface Status {
  installed: boolean;
  version: string | null;
  authenticated: boolean;
  tokenFromEnvironment?: true;
}

const STATES = ["idle", "starting", "waiting", "checking", "done", "failed"];
const ACTIVE = ["starting", "waiting", "checking"];

function Badge({ ok, label }: { ok: boolean; label: string }) {
  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold uppercase ${ok ? "bg-green-500/20 text-green-300" : "bg-white/5 text-white/40"}`}>
      {ok ? <CheckCircle2 size={10} /> : <XCircle size={10} />}
      {label}
    </span>
  );
}

export function ClaudeCodeCard({ onChange }: { onChange: () => void }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [signIn, setSignIn] = useState<ClaudeCodeSignIn>({ state: "idle" });
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  // The parent's callback changes every render; the effects below must not.
  const changed = useRef(onChange);
  changed.current = onChange;

  const readStatus = useCallback(async () => {
    try {
      const s = await readJson<Status & { error?: string }>("/api/claude-code/status");
      if (typeof s?.installed === "boolean") setStatus(s);
      else setError(s?.error || "Couldn't check Claude Code.");
    } catch {
      setError("Couldn't check Claude Code.");
    }
  }, []);

  const readSignIn = useCallback(async () => {
    try {
      const s = await readJson<ClaudeCodeSignIn & { error?: string }>("/api/claude-code/sign-in");
      if (s && STATES.includes(s.state)) setSignIn(s);
      else setError((s as { error?: string })?.error || "Couldn't read the sign-in.");
    } catch {
      setError("Couldn't read the sign-in.");
    }
  }, []);

  useEffect(() => {
    void readStatus();
    void readSignIn();
  }, [readStatus, readSignIn]);

  // Once a sign-in has finished, check again.
  useEffect(() => {
    if (signIn.state !== "done") return;
    void readStatus();
    changed.current();
  }, [signIn.state, readStatus]);

  // Follow a running sign-in, on a steady beat that a failed read does not stop.
  const active = ACTIVE.includes(signIn.state);
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => void readSignIn(), 1500);
    return () => clearInterval(t);
  }, [active, readSignIn]);

  /** Send a write, show its refusal, then read where the sign-in stands. */
  const act = async (send: () => Promise<Response>, fallback: string) => {
    setError(null);
    try {
      const res = await send();
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error || fallback);
        return false;
      }
    } catch {
      setError(fallback);
      return false;
    }
    await readSignIn();
    return true;
  };

  const start = () => act(() => sendJson("/api/claude-code/sign-in", "POST", {}), "Couldn't start the sign-in.");
  const send = async () => {
    const pasted = code.trim();
    if (!pasted) return;
    if (await act(() => sendJson("/api/claude-code/sign-in/code", "POST", { code: pasted }), "Couldn't send the code.")) setCode("");
  };
  const cancel = () => act(() => sendJson("/api/claude-code/sign-in", "DELETE", {}), "Couldn't cancel the sign-in.");
  const signOut = async () => {
    await act(() => sendJson("/api/claude-code/sign-out", "POST", {}), "Couldn't sign Claude Code out.");
    await readStatus();
    changed.current();
  };

  const signedIn = !!status?.authenticated;
  const linkShown = signIn.state === "waiting" || signIn.state === "checking";

  return (
    <div className="mt-4 p-4 rounded-xl border border-white/10 bg-black/30 space-y-3 text-sm">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <h3 className="font-display text-sm uppercase tracking-widest text-gold-300 flex items-center gap-2">
          <Terminal size={14} /> Claude Code (your subscription)
        </h3>
        <div className="flex items-center gap-1 flex-wrap">
          <Badge ok={!!status?.installed} label={status?.installed ? `Installed${status.version ? ` · ${status.version}` : ""}` : "Not installed"} />
          <Badge ok={signedIn} label={signedIn ? "Signed in" : "Not signed in"} />
        </div>
      </div>
      <p className="text-xs text-white/50 leading-relaxed">
        Answers through your own Claude Pro or Max plan, with no API key. Claude Code keeps its login on this computer;
        Tusk's Vault never sees it. On a desktop install, install Claude Code from{" "}
        <a className="underline" href="https://docs.claude.com/en/docs/claude-code" target="_blank" rel="noreferrer">
          docs.claude.com/en/docs/claude-code
        </a>{" "}
        first; the Docker version downloads it when you press Sign in.
      </p>

      {status?.tokenFromEnvironment ? (
        <p className="text-xs text-white/60">
          Signed in with a long-lived token set on the server (CLAUDE_CODE_OAUTH_TOKEN). It takes the place of a sign-in
          from here; remove it there to sign in or out from Settings.
        </p>
      ) : (
      <div className="flex items-center gap-2 flex-wrap">
        <button
          onClick={() => void start()}
          disabled={signIn.state === "starting" || signIn.state === "checking"}
          className="flex items-center gap-1 px-3 py-1.5 bg-gold-500 hover:bg-gold-400 text-ink-950 disabled:opacity-40 rounded-lg text-xs font-bold"
        >
          <LogIn size={12} /> {linkShown ? "Start again" : signedIn ? "Sign in again" : "Sign in to Claude Code"}
        </button>
        {signedIn && (
          <button
            onClick={() => void signOut()}
            className="flex items-center gap-1 px-3 py-1.5 bg-white/5 hover:bg-white/10 border border-white/10 rounded-lg text-xs font-bold"
          >
            <LogOut size={12} /> Sign out
          </button>
        )}
        {signIn.state === "starting" && (
          <button onClick={() => void cancel()} className="px-3 py-1.5 bg-white/5 hover:bg-white/10 rounded-lg text-xs font-bold">
            Cancel
          </button>
        )}
      </div>
      )}

      {signIn.state === "starting" && (
        <p className="text-xs text-white/60">
          Starting Claude Code's sign-in… The first time in the Docker version this downloads Claude Code, which takes a
          minute or two.
        </p>
      )}
      {signIn.state === "done" && <p className="text-xs text-green-300">Signed in to Claude Code.</p>}
      {signIn.state === "failed" && <p className="text-xs text-red-300">{signIn.message}</p>}

      {linkShown && (
        <div className="space-y-2 p-3 bg-black/40 rounded-xl border border-gold-400/25">
          <ol className="ml-4 list-decimal space-y-1 text-xs text-white/70">
            <li>
              <a className="inline-flex items-center gap-1 underline text-gold-200" href={signIn.url} target="_blank" rel="noreferrer noopener">
                Open Claude's sign-in page <ExternalLink size={10} />
              </a>{" "}
              and approve the sign-in.
            </li>
            <li>Copy the code it shows you, paste it here, and press Finish.</li>
          </ol>
          <div className="flex gap-2">
            <input
              aria-label="Sign-in code"
              placeholder="Paste the code here"
              value={code}
              onChange={e => setCode(e.target.value)}
              onKeyDown={e => {
                if (e.key === "Enter") void send();
              }}
              disabled={signIn.state === "checking"}
              autoComplete="off"
              spellCheck={false}
              className="flex-1 bg-black/50 border border-white/10 rounded-lg px-3 py-2 text-xs text-white placeholder:text-white/30 font-mono"
            />
            <button
              onClick={() => void send()}
              disabled={signIn.state === "checking" || !code.trim()}
              className="px-3 py-1.5 bg-gold-500 hover:bg-gold-400 text-ink-950 disabled:opacity-40 rounded-lg text-xs font-bold"
            >
              {signIn.state === "checking" ? "Checking…" : "Finish"}
            </button>
            <button onClick={() => void cancel()} className="px-3 py-1.5 bg-white/5 hover:bg-white/10 rounded-lg text-xs font-bold">
              Cancel
            </button>
          </div>
          {signIn.state === "waiting" && signIn.message && <p className="text-xs text-yellow-200/90">{signIn.message}</p>}
          <p className="text-[10px] text-white/40">
            If a browser tab opened by itself and you approved the sign-in there, this finishes on its own.
          </p>
        </div>
      )}

      {error && <p className="text-xs text-red-300">{error}</p>}
    </div>
  );
}
