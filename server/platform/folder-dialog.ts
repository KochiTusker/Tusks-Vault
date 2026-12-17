// The computer's own "choose a folder" window, opened by the server on the
// desktop it runs on.
//
// Only where the server and the user share a desktop: the route that calls
// this is loopbackOnly, and canOpenFolderWindow() says no on a machine with no
// screen (a container, a cloud host, a headless Linux box). There the
// dashboard uses the browser's own folder window instead
// (src/lib/browser-folder.ts), which reads the folder in the browser.
//
// Every command line is fixed text: no request input reaches a program's
// arguments. The same dialog as Tusk's Tomes uses, copied rather than shared.

import { spawn } from "node:child_process";

export type FolderDialogResult =
  | { ok: true; path: string }
  | { ok: false; reason: "cancelled" | "unavailable" | "error"; detail?: string };

/** What the folder window is for. The title is fixed text per purpose, never
 *  anything a request supplies. */
export type FolderPurpose = "vault" | "lore";
const PROMPTS: Record<FolderPurpose, string> = {
  vault: "Choose your Obsidian vault folder",
  lore: "Choose your lore folder",
};
/** The user has to find the folder and click; give them time. */
const TIMEOUT_MS = 180_000;

/** Can this server show a folder window to the person using it? Windows and
 *  macOS always have a desktop; Linux only with a display server. */
export function canOpenFolderWindow(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env
): boolean {
  if (platform === "win32" || platform === "darwin") return true;
  return !!((env.DISPLAY ?? "").trim() || (env.WAYLAND_DISPLAY ?? "").trim());
}

function run(command: string, args: string[]): Promise<{ stdout: string; stderr: string; spawnError?: string }> {
  return new Promise(resolve => {
    let stdout = "";
    let stderr = "";
    let settled = false;
    const done = (r: { stdout: string; stderr: string; spawnError?: string }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(r);
    };
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(command, args, { shell: false, windowsHide: false });
    } catch (err) {
      resolve({ stdout: "", stderr: "", spawnError: (err as Error).message });
      return;
    }
    const timer = setTimeout(() => {
      child.kill();
      // Left open too long: the same as closing it without choosing.
      done({ stdout: "", stderr: "cancelled" });
    }, TIMEOUT_MS);
    child.stdout?.on("data", c => (stdout += String(c)));
    child.stderr?.on("data", c => (stderr += String(c)));
    child.on("error", err => done({ stdout, stderr, spawnError: err.message }));
    child.on("exit", () => done({ stdout, stderr }));
  });
}

// Windows' own Explorer-style folder window (IFileOpenDialog with
// FOS_PICKFOLDERS), the one File Explorer's "Open folder" uses, not the small
// tree of WinForms' FolderBrowserDialog. Windows PowerShell 5.1 runs on .NET
// Framework, whose FolderBrowserDialog is that tree, so the dialog is called
// through COM. Should the COM call fail on some build, the tree is the
// fallback: a smaller window beats none.
const windowsScript = (prompt: string) => String.raw`
$ErrorActionPreference = 'Stop'
# The path goes back as UTF-8, so a folder named in any script arrives intact.
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms | Out-Null
# An invisible always-on-top owner, so the window opens in front of the
# browser rather than behind it.
$owner = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true; ShowInTaskbar = $false; Opacity = 0 }
$owner.Show()
try {
Add-Type -Language CSharp -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
[ComImport, Guid("DC1C5A9C-E88A-4dde-A5A1-60F82A20AEF7")] class TusksFileOpenDialog {}
[ComImport, Guid("43826d1e-e718-42ee-bc55-a1e261c37bfe"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface TusksShellItem {
  void BindToHandler(); void GetParent();
  [PreserveSig] int GetDisplayName(uint sigdn, out IntPtr name);
  void GetAttributes(); void Compare();
}
[ComImport, Guid("42f85136-db7e-439c-85f1-e4075d135fc8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface TusksFileDialog {
  [PreserveSig] int Show(IntPtr parent);
  void SetFileTypes(); void SetFileTypeIndex(); void GetFileTypeIndex(); void Advise(); void Unadvise();
  void SetOptions(uint fos); void GetOptions(out uint fos);
  void SetDefaultFolder(); void SetFolder(); void GetFolder(); void GetCurrentSelection();
  void SetFileName(); void GetFileName();
  void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string title);
  void SetOkButtonLabel(); void SetFileNameLabel();
  void GetResult(out TusksShellItem item);
}
public static class TusksFolderWindow {
  public static string Pick(string title, IntPtr owner) {
    var d = (TusksFileDialog)new TusksFileOpenDialog();
    uint o; d.GetOptions(out o);
    d.SetOptions(o | 0x20 | 0x40); // FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM
    d.SetTitle(title);
    if (d.Show(owner) != 0) return "";
    TusksShellItem item; d.GetResult(out item);
    IntPtr p; if (item.GetDisplayName(0x80058000, out p) != 0) return ""; // SIGDN_FILESYSPATH
    try { return Marshal.PtrToStringUni(p); } finally { Marshal.FreeCoTaskMem(p); }
  }
}
"@
  [Console]::Out.Write([TusksFolderWindow]::Pick('${prompt}', $owner.Handle))
} catch {
  $f = New-Object System.Windows.Forms.FolderBrowserDialog
  $f.Description = '${prompt}'
  $f.ShowNewFolderButton = $false
  if ($f.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($f.SelectedPath) }
}
`;

async function pickWindows(prompt: string): Promise<FolderDialogResult> {
  // -STA: COM dialogs need a single-threaded apartment. The script goes in
  // encoded, so no quoting rule of any shell is involved.
  const encoded = Buffer.from(windowsScript(prompt), "utf16le").toString("base64");
  const r = await run("powershell", ["-NoProfile", "-STA", "-NonInteractive", "-EncodedCommand", encoded]);
  if (r.spawnError) return { ok: false, reason: "unavailable", detail: r.spawnError };
  const p = r.stdout.trim();
  return p ? { ok: true, path: p } : { ok: false, reason: "cancelled" };
}

async function pickMac(prompt: string): Promise<FolderDialogResult> {
  const r = await run("osascript", ["-e", `POSIX path of (choose folder with prompt "${prompt}")`]);
  if (r.spawnError) return { ok: false, reason: "unavailable", detail: r.spawnError };
  const p = r.stdout.trim();
  if (p) return { ok: true, path: p };
  return { ok: false, reason: /cancel/i.test(r.stderr) ? "cancelled" : "error", detail: r.stderr.trim() || undefined };
}

async function pickLinux(prompt: string): Promise<FolderDialogResult> {
  const zen = await run("zenity", ["--file-selection", "--directory", `--title=${prompt}`]);
  if (!zen.spawnError) {
    const p = zen.stdout.trim();
    return p ? { ok: true, path: p } : { ok: false, reason: "cancelled" };
  }
  const kd = await run("kdialog", ["--getexistingdirectory", "--title", prompt]);
  if (!kd.spawnError) {
    const p = kd.stdout.trim();
    return p ? { ok: true, path: p } : { ok: false, reason: "cancelled" };
  }
  return { ok: false, reason: "unavailable", detail: "No folder window found (install zenity or kdialog, or paste the path)." };
}

/** Open the folder window and answer the folder chosen. */
export async function pickFolder(purpose: FolderPurpose = "vault"): Promise<FolderDialogResult> {
  const prompt = PROMPTS[purpose];
  if (!canOpenFolderWindow()) return { ok: false, reason: "unavailable", detail: "This computer has no screen to show a folder window on." };
  try {
    if (process.platform === "win32") return await pickWindows(prompt);
    if (process.platform === "darwin") return await pickMac(prompt);
    return await pickLinux(prompt);
  } catch (err) {
    return { ok: false, reason: "error", detail: (err as Error).message };
  }
}
