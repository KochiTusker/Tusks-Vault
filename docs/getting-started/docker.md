# Install with Docker, step by step

← Back to [README](../../README.md)

Docker is the recommended way to install Tusk's Vault. This page walks through it one step at a time. You do not need to know what Docker is. The full reference, with every setting, is [Running it in a container](installation.md#running-it-in-a-container-recommended).

---

## Step 1. Install Docker

- **Windows or Mac:** install **Docker Desktop** from <https://www.docker.com/products/docker-desktop/>. Open it once and wait until it says it is running.
- **Linux:** install **Docker Engine** with the **Compose** plugin.

You do not install Node.js, Git or the embedding model. No graphics card is needed.

## Step 2. Get Vault

Pick one:

- **Download the ZIP** from <https://github.com/KochiTusker/Tusks-Vault> (the green **Code** button, then **Download ZIP**) and unzip it.
- **Or clone it** with Git: `git clone https://github.com/KochiTusker/Tusks-Vault`.

Do not put the folder anywhere with a `%` sign in its path. Docker cannot use it.

## Step 3. Start Vault

1. Make sure Docker is running.
2. Open the `docker` folder inside the Vault folder.
3. Double-click **Start-Vault.bat** (Windows) or **Start Vault.command** (Mac).

The first build takes a few minutes. Later starts take seconds. When it is ready, Vault opens in your browser at <http://localhost:3000>.

On Linux, open a terminal in the Vault folder and run `./docker/vault.sh start`.

If your computer stops the double-click the first time (common with a ZIP), see the Windows and Mac notes in the Docker section of [Installation](installation.md).

## Step 4. Choose your folders

Double-click **Choose-Folders.bat** (Windows) or **Choose Folders.command** (Mac). Pick your lore folder and, if you keep one, your Obsidian vault. If Vault is running, it restarts to apply them. The Obsidian vault is read-only, so Vault never changes a note.

Then, in the dashboard, press **Choose vault…** (under **Lore → Lore source**, or in **Settings → Integrations**) and pick your vault folder. Or paste `/srv/Obsidian` as the vault path.

On Linux, run `./docker/vault.sh choose-folders`.

## Step 5. Connect an AI

Open **Settings** in Vault. Pick one:

- **Claude Code.** It comes with Docker too. Press **Sign in to Claude Code**. The first time, Vault downloads it into your own Docker volume, then shows a link and a box for the code. Open the link, approve, and paste the code back. Your login stays in your volume and is never stored in the image. If you prefer a launcher, use **Login-Claude.bat** or **Login Claude.command** with Vault running.
- **An API key.** Add an OpenRouter or Gemini key in **Settings**. See [Choosing a provider](choosing-a-provider.md).

## Step 6. Ask your first question

Ask something your notes cover. Vault answers with the file each claim came from.

---

## Day to day

| To do this | Windows | Mac | Linux |
|---|---|---|---|
| Start Vault | Docker Desktop's Start button, or `Start-Vault.bat` | Docker Desktop's Start button, or `Start Vault.command` | `./docker/vault.sh start` |
| Stop Vault | Docker Desktop's Stop button, or `Stop-Vault.bat` | Docker Desktop's Stop button, or `Stop Vault.command` | `./docker/vault.sh stop` |
| Get the newest version | `Update-Vault.bat` | `Update Vault.command` | `./docker/vault.sh update` |

After the first start, Docker Desktop's own Start and Stop buttons are all you need: Vault answers on the same address, <http://localhost:3000>, and comes back by itself when Docker Desktop starts. Stopping keeps your keys, settings, lore and Claude Code login. To update, see [Updating](#updating).

## Updating

Vault in Docker cannot update itself from inside the container. Open **Settings → Maintenance → Updates** and press **Check** to see whether a newer version exists. It says **Up to date**, or **Update available** with the version number. Nothing is checked until you press it.

To update:

1. Close any terminal that is running Vault. Docker Desktop can stay open.
2. Double-click **Update-Vault.bat** (Windows) or **Update Vault.command** (Mac), in the `docker` folder. On Linux, run `./docker/vault.sh update` in the Vault folder.
3. Wait for it to say Vault is updated. It rebuilds, starts Vault again and opens it.

It gets the newest version with `git pull --ff-only`, rebuilds the image, and brings Claude Code up to date if you use it. If you downloaded a ZIP instead of cloning, it asks you to download the newest ZIP and unpack it over the folder. If you edited any of Vault's own files it stops and lists them. Your keys, settings, lore folder, Obsidian vault and Claude Code login are kept: they live in your folders and Docker volumes, not in the image.

## Where your data lives

- **Your lore folder** stays in the folder you chose.
- **Your keys and settings** live in a Docker volume named `tusks-vault-config`.
- **Claude Code and its login** live in a Docker volume named `tusks-vault-home`.

Never run `docker compose down -v`. It deletes those volumes, and with them your keys, settings and Claude Code login.

Do not run a desktop Vault and the Docker version on the same lore folder at the same time. Both write to it.

## When something goes wrong

- Make sure Docker Desktop is running, then start Vault again.
- If port 3000 is taken (for example by a desktop Vault), add `VAULT_PORT=3001` to a file named `.env` in the Vault folder.
- Open **Settings** and make a **Diagnostics bundle**. It holds what is needed to find the problem, and it works in the container.
- Check [Known issues](../troubleshooting/known-issues.md), then [file an issue](https://github.com/KochiTusker/Tusks-Vault/issues).
