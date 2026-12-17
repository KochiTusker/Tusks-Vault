# Tusk's Vault in Docker, for Windows (PowerShell 5.1 or newer).
#
#   .\docker\vault.ps1 start           build and start Vault, then open it in your browser
#   .\docker\vault.ps1 stop            stop it (everything you made is kept)
#   .\docker\vault.ps1 update          get the newest version, then start it
#   .\docker\vault.ps1 login-claude    sign in to Claude Code inside Vault
#   .\docker\vault.ps1 choose-folders  pick your lore folder and, if you use one, an Obsidian vault
#
# The .bat files beside this script run these for you.
# It never deletes anything: your keys, settings and Claude Code login live in
# Docker volumes that only you can remove, and your lore stays in your folder.
# The commands, messages and exit codes match vault.sh (macOS, Linux); change
# one, change both.

param([Parameter(Position = 0)][string]$Command = "")

$ErrorActionPreference = "Continue"
$StartDir = (Get-Location).Path
# compose.yaml, .env and the git checkout all live one level above this file.
# Every command runs from there, so it does not matter where it was started.
$Here = Split-Path -Parent $MyInvocation.MyCommand.Path
$Root = Split-Path -Parent $Here
Set-Location -LiteralPath $Root

function Say($m)  { Write-Host " $m" }
function Warn($m) { Write-Host " [note] $m" }
function Die($m)  { [Console]::Error.WriteLine(" [error] $m"); exit 1 }

# ---- Settings: .env at the repo root, overridden by the environment ----------
# .env can hold API keys, so nothing here ever prints it.
$EnvFile = Join-Path $Root ".env"
$Utf8 = New-Object System.Text.UTF8Encoding($false)

function Get-EnvValue($name) {
    if (-not (Test-Path -LiteralPath $EnvFile)) { return "" }
    $value = ""
    foreach ($line in [System.IO.File]::ReadAllLines($EnvFile)) {
        if ($line -match "^\s*$([regex]::Escape($name))\s*=\s*(.*)$") { $value = $Matches[1] }
    }
    if ($value -notmatch "^[`"']") { $value = $value -replace "\s+#.*$", "" }
    $value = $value.Trim()
    if ($value -match '^"(.*)"$' -or $value -match "^'(.*)'$") { $value = $Matches[1] }
    return $value
}
# Replace this key's line and leave every other line exactly as it was.
function Set-EnvValue($name, $value) {
    $text = ""
    if (Test-Path -LiteralPath $EnvFile) { $text = [System.IO.File]::ReadAllText($EnvFile) }
    $eol = "`n"
    if ($text.Contains("`r`n")) { $eol = "`r`n" }
    $kept = New-Object System.Collections.Generic.List[string]
    $pattern = "^\s*$([regex]::Escape($name))\s*="
    foreach ($line in ($text -split "`n")) {
        # A trailing "`r" belongs to its line and is kept with it.
        if ($line -notmatch $pattern) { $kept.Add($line) }
    }
    $body = ($kept -join "`n")
    # An editor may have left the last line without its newline.
    if ($body.Length -gt 0 -and -not $body.EndsWith("`n")) { $body += $eol }
    $body += "$name=$value$eol"
    # Written beside .env and moved over it, so an interrupted write never
    # leaves .env half-written: it holds the user's keys.
    $tmp = "$EnvFile.tmp"
    try {
        [System.IO.File]::WriteAllText($tmp, $body, $Utf8)
        Move-Item -LiteralPath $tmp -Destination $EnvFile -Force -ErrorAction Stop
    } catch {
        Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue
        Die "Could not write .env, so nothing was changed."
    }
}
function Get-Setting($name, $default) {
    $v = [Environment]::GetEnvironmentVariable($name)
    if (-not $v) { $v = Get-EnvValue $name }
    if (-not $v) { $v = $default }
    return $v
}

# ---- Docker ------------------------------------------------------------------
function Test-Native { # run a program quietly; true when it exits 0
    param([string]$Exe, [string[]]$Arguments)
    & $Exe @Arguments *> $null
    return ($LASTEXITCODE -eq 0)
}

function Assert-Docker {
    # Docker Compose cannot use a folder whose path holds a % sign.
    if ($Root.Contains("%")) {
        Die ("The folder Vault is in has a % sign in its path:`n           $Root`n" +
             "         Docker cannot use a folder with a % in its path. Rename or move the`n" +
             "         folder, then try again.")
    }
    if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
        Die "Docker is not installed. Install Docker Desktop (https://www.docker.com/products/docker-desktop/), or Docker Engine with Compose on Linux, then try again."
    }
    if (-not (Test-Native "docker" @("compose", "version"))) {
        Die "Docker Compose is missing. Install the docker-compose-plugin package (or Docker Desktop), then try again."
    }
    if (-not (Test-Native "docker" @("info"))) {
        Die "Docker is not running. Start Docker Desktop, then try again."
    }
}

function Test-Running {
    $id = & docker compose ps -q vault 2>$null
    return [bool]$id
}

# Whether the address answers at all; any HTTP answer counts (a 4xx or 5xx
# still raises in Invoke-WebRequest, and that is an answer too).
function Test-Answers($url) {
    try {
        Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 3 | Out-Null
        return $true
    } catch {
        return ($null -ne $_.Exception.Response)
    }
}

# ---- Commands ----------------------------------------------------------------
function Invoke-Start {
    Assert-Docker
    $port = Get-Setting "VAULT_PORT" "3000"
    $url = "http://localhost:$port"
    # Docker publishes the port on 127.0.0.1 only; localhost tries ::1 first.
    $probe = "http://127.0.0.1:$port"

    Say "Starting Tusk's Vault. The first build takes a few minutes; later starts take seconds..."
    & docker compose up -d --build
    if ($LASTEXITCODE -ne 0) { Die "Docker could not start Tusk's Vault. The message above says why." }

    $limit = [int](Get-Setting "VAULT_START_TIMEOUT" "180")
    $waited = 0
    while (-not (Test-Answers $probe)) {
        if ($waited -ge $limit) { Die "Tusk's Vault did not answer at $url. Run: docker compose logs vault" }
        Start-Sleep -Seconds 2
        $waited += 2
    }

    Start-Process $url
    Say ""
    Say "READY - Tusk's Vault is running at $url"
    Say "It keeps running in Docker until you stop it, and starts again with Docker."
}

function Invoke-Stop {
    Assert-Docker
    & docker compose stop
    if ($LASTEXITCODE -ne 0) { Die "Docker could not stop Tusk's Vault." }
    Say "Tusk's Vault is stopped. Your keys, settings, lore and logins are kept."
}

function Invoke-Update {
    if (Test-Path -LiteralPath (Join-Path $Root ".git")) {
        if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
            Die "Git is not installed, so Vault cannot update itself. Install Git, or download the newest ZIP and unpack it over this folder."
        }
        # Files of the user's own (notes, Thumbs.db) do not block an update:
        # git pull --ff-only already refuses if one would be overwritten.
        $changed = & git status --porcelain --untracked-files=no 2>$null
        if ($changed) {
            [Console]::Error.WriteLine(" [error] These files that belong to Vault have been edited, so nothing was updated:")
            foreach ($line in $changed) { [Console]::Error.WriteLine("           $line") }
            [Console]::Error.WriteLine("         Copy out anything you want to keep, then undo those edits (git checkout -- .) and try again.")
            exit 1
        }
        Assert-Docker
        Say "Getting the newest Tusk's Vault..."
        & git pull --ff-only
        if ($LASTEXITCODE -ne 0) { Die "The update did not complete. Nothing was changed." }
    } else {
        Die "This folder was not downloaded with Git. Download the newest ZIP from the Vault page, unpack it over this folder, then run Start."
    }

    Say "Rebuilding and starting Tusk's Vault..."
    & docker compose up -d --build
    if ($LASTEXITCODE -ne 0) { Die "Docker could not start Tusk's Vault. The message above says why." }
    # Claude Code is not in the image; it lives in your own volume. After an
    # update this puts the newly tested version in place for anyone signed in.
    if (Test-Native "docker" @("compose", "exec", "-T", "vault", "sh", "-c", "command -v claude")) {
        & docker compose exec -T vault vault-fetch refresh
        if ($LASTEXITCODE -ne 0) { Warn "Could not bring Claude Code up to date. Run Login Claude to try again." }
    }
    Say "Tusk's Vault is updated."
}

function Invoke-LoginClaude {
    Assert-Docker
    if (-not (Test-Running)) { Die "Start Tusk's Vault first." }
    & docker compose exec -it vault vault-fetch login claude
    if ($LASTEXITCODE -ne 0) { Die "The sign-in did not finish." }
    Say "Then choose Claude Code in Vault's Settings."
}

# ---- Folders -----------------------------------------------------------------
# Inside Docker, Vault cannot open a folder window, so the folders stay on this
# computer and are mounted from LORE_DIR and OBSIDIAN_DIR in .env.
# The full File Explorer folder window (the one Windows uses for Save As), not
# the small tree-only folder browser. It is modal and owned by a topmost window
# that is shown and brought to the front first, so it opens in front of the
# console and waits until a folder is chosen or the window is cancelled.
$FolderWindowSource = @"
using System;
using System.Runtime.InteropServices;
using System.Windows.Forms;

public static class TusksFolderWindow {
    [ComImport, Guid("DC1C5A9C-E88A-4dde-A5A1-60F82A20AEF7")]
    private class FileOpenDialogCom { }

    [ComImport, Guid("42f85136-db7e-439c-85f1-e4075d135fc8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IFileOpenDialog {
        [PreserveSig] int Show(IntPtr parent);
        void SetFileTypes(uint cFileTypes, IntPtr rgFilterSpec);
        void SetFileTypeIndex(uint iFileType);
        void GetFileTypeIndex(out uint piFileType);
        void Advise(IntPtr pfde, out uint pdwCookie);
        void Unadvise(uint dwCookie);
        void SetOptions(uint fos);
        void GetOptions(out uint pfos);
        void SetDefaultFolder(IShellItem psi);
        void SetFolder(IShellItem psi);
        void GetFolder(out IShellItem ppsi);
        void GetCurrentSelection(out IShellItem ppsi);
        void SetFileName([MarshalAs(UnmanagedType.LPWStr)] string pszName);
        void GetFileName([MarshalAs(UnmanagedType.LPWStr)] out string pszName);
        void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string pszTitle);
        void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string pszText);
        void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)] string pszLabel);
        void GetResult(out IShellItem ppsi);
    }

    [ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IShellItem {
        void BindToHandler(IntPtr pbc, ref Guid bhid, ref Guid riid, out IntPtr ppv);
        void GetParent(out IShellItem ppsi);
        void GetDisplayName(uint sigdnName, [MarshalAs(UnmanagedType.LPWStr)] out string ppszName);
        void GetAttributes(uint sfgaoMask, out uint psfgaoAttribs);
        void Compare(IShellItem psi, uint hint, out int piOrder);
    }

    private const uint FOS_PICKFOLDERS = 0x20;
    private const uint FOS_FORCEFILESYSTEM = 0x40;
    private const uint FOS_PATHMUSTEXIST = 0x800;
    private const uint SIGDN_FILESYSPATH = 0x80058000;
    private const int ERROR_CANCELLED = unchecked((int)0x800704C7);

    // The chosen folder, or null when the window was cancelled.
    public static string Pick(string title) {
        Form owner = new Form();
        owner.TopMost = true;
        owner.ShowInTaskbar = false;
        owner.FormBorderStyle = FormBorderStyle.None;
        owner.StartPosition = FormStartPosition.CenterScreen;
        owner.Size = new System.Drawing.Size(1, 1);
        owner.Opacity = 0;
        try {
            owner.Show();
            owner.Activate();
            IFileOpenDialog dialog = (IFileOpenDialog)new FileOpenDialogCom();
            uint options;
            dialog.GetOptions(out options);
            dialog.SetOptions(options | FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM | FOS_PATHMUSTEXIST);
            dialog.SetTitle(title);
            dialog.SetOkButtonLabel("Use this folder");
            int hr = dialog.Show(owner.Handle);
            if (hr == ERROR_CANCELLED) return null;
            if (hr != 0) Marshal.ThrowExceptionForHR(hr);
            IShellItem item;
            dialog.GetResult(out item);
            string path;
            item.GetDisplayName(SIGDN_FILESYSPATH, out path);
            return path;
        } finally {
            owner.Close();
            owner.Dispose();
        }
    }
}
"@

function Show-FolderWindow($title) {
    if (-not ("TusksFolderWindow" -as [type])) {
        Add-Type -TypeDefinition $FolderWindowSource -ReferencedAssemblies System.Windows.Forms, System.Drawing
    }
    return [TusksFolderWindow]::Pick($title)
}

function Select-Folder($message, [bool]$optional) {
    if ($optional) {
        $answer = Read-Host " $message Choose one now? [y/N]"
        if ($answer -notmatch "^(y|yes)$") { return "" }
    }
    try {
        $picked = Show-FolderWindow $message
        if ($picked) { return $picked }
        return ""
    } catch {
        $hint = "keep it as it is"
        if ($optional) { $hint = "skip" }
        return (Read-Host " $message Type or paste its full path, or press Enter to $hint")
    }
}

# A chosen folder as an absolute path with forward slashes, or an error.
function Resolve-Folder($chosen) {
    $chosen = $chosen.Trim().Trim('"').Trim("'")
    if (-not [System.IO.Path]::IsPathRooted($chosen)) { $chosen = Join-Path $StartDir $chosen }
    if (-not (Test-Path -LiteralPath $chosen -PathType Container)) { Die "That folder does not exist: $chosen" }
    return ((Resolve-Path -LiteralPath $chosen).ProviderPath -replace "\\", "/")
}

# Compose reads .env itself: a space-hash starts a comment and a dollar sign
# starts a substitution, so those paths are written in double quotes with
# backslash, double quote and dollar escaped (a folder name can hold an
# apostrophe, which single quotes cannot).
function Format-EnvPath($path) {
    if ($path -match ' #' -or $path.Contains('$')) { return '"' + ($path -replace '([\\"$])', '\$1') + '"' }
    return $path
}

function Invoke-ChooseFolders {
    Say "Vault keeps its campaign notes in your lore folder, on this computer."
    Say "Choose the folder to use (the default is a folder named Tusks-Lore beside the Vault folder)."
    $changed = $false
    $lore = Select-Folder "Choose your lore folder." $false
    if ($lore) {
        $lore = Resolve-Folder $lore
        Set-EnvValue "LORE_DIR" (Format-EnvPath $lore)
        Say "Your lore folder is now: $lore"
        $changed = $true
    } else {
        Say "Lore folder unchanged."
    }

    $obs = Select-Folder "Do you use an Obsidian vault with Vault?" $true
    if ($obs) {
        $obs = Resolve-Folder $obs
        if (-not (Test-Path -LiteralPath (Join-Path $obs ".obsidian") -PathType Container)) {
            Warn "This does not look like an Obsidian vault (no .obsidian folder); using it anyway."
        }
        Set-EnvValue "OBSIDIAN_DIR" (Format-EnvPath $obs)
        Say "Your Obsidian vault is now: $obs"
        Say "It is mounted read-only: nothing in Docker can change a note. In Vault's Settings, choose /srv/Obsidian as the vault."
        $changed = $true
    } else {
        Say "Obsidian vault unchanged."
    }

    if (-not $changed) { Say "Nothing changed."; return }
    if ((Get-Command docker -ErrorAction SilentlyContinue) -and (Test-Native "docker" @("info")) -and (Test-Running)) {
        Say "Restarting Tusk's Vault so it can see the folders..."
        & docker compose up -d
        if ($LASTEXITCODE -ne 0) { Die "Docker could not restart Tusk's Vault. The message above says why." }
    } else {
        Say "Start Tusk's Vault to use them."
    }
}

function Show-Usage {
    Get-Content -LiteralPath $PSCommandPath | Select-Object -Skip 3 -First 5 | ForEach-Object { $_ -replace "^# ?", "" }
}

switch ($Command) {
    "start"          { Invoke-Start }
    "stop"           { Invoke-Stop }
    "update"         { Invoke-Update }
    "login-claude"   { Invoke-LoginClaude }
    "choose-folders" { Invoke-ChooseFolders }
    { $_ -in @("", "help", "-h", "--help") } { Show-Usage }
    default          { Show-Usage; exit 2 }
}
