# NEXO WhatsApp Bot

Group management, moderation, security, AI and media downloads over WhatsApp Web (Baileys), with MongoDB.

**Created by Claude (Anthropic AI)**

> Baileys is an **unofficial** WhatsApp integration. WhatsApp can restrict or ban numbers that use it.
> Use a spare number, not your main one.

## Requirements
Node.js 22+, Python 3.10+, FFmpeg, MongoDB (local or Atlas), PM2.

## Run on a PC (local)

The bot runs only while the PC is on, awake and online.

**1. Install the programs**

Windows (PowerShell):
```powershell
winget install --id OpenJS.NodeJS.LTS -e --source winget
winget install --id Python.Python.3.12 -e --source winget
winget install --id Gyan.FFmpeg -e --source winget
winget install --id Git.Git -e --source winget
```
Close and reopen PowerShell, then check `node -v` (22 or newer), `python --version` and `ffmpeg -version`.

Linux (Ubuntu): use the first block of commands in the VPS section below.

macOS (Homebrew): `brew install node python ffmpeg git`

**2. Database:** create a free [MongoDB Atlas](https://www.mongodb.com/atlas) cluster and copy its connection
string, or install MongoDB Community Server on the PC and use `mongodb://127.0.0.1:27017/nexo`.

**3. Get the bot**
```bash
git clone https://github.com/slbjs/NEXO-WhatsApp-Bot.git nexo
cd Nexo-WhataApp-Bot
npm install --omit=dev
```

**4. Set up Python and settings**

Windows (PowerShell):
```powershell
python -m venv .venv
.venv\Scripts\python.exe -m pip install -r requirements.txt
copy .env.example .env
notepad .env
```

Linux / macOS:
```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
cp .env.example .env
nano .env
```

In `.env` set:
```
MONGODB_URI=your connection string
BOT_OWNER_NUMBER=947XXXXXXXX
PYTHON_BIN=C:\Users\YOU\nexo\.venv\Scripts\python.exe
```
On Linux or macOS, `PYTHON_BIN` is the full path to `.venv/bin/python`.

**5. Start**
```bash
npm start
```
Scan the QR with the phone: *WhatsApp > Linked devices > Link a device*. Press Ctrl+C to stop.
Later, open the folder and run `npm start` again; no new scan is needed.

Optional automatic restart: `npm i -g pm2`, then `pm2 start ecosystem.config.cjs` and `pm2 logs nexo`.

## Run on an Android phone (Termux)

The bot runs inside Ubuntu in Termux, because some libraries it needs do not install on plain Termux.
Use a 64-bit phone with a few GB free, and a **free MongoDB Atlas** database (no database server on the phone).

**1. Install Termux** from [F-Droid](https://f-droid.org/packages/com.termux/) or its GitHub releases, then:
```bash
pkg update && pkg upgrade -y
pkg install -y proot-distro
proot-distro install ubuntu:24.04
termux-wake-lock
proot-distro login ubuntu
```
(If your `proot-distro` is older and rejects `ubuntu:24.04`, use `proot-distro install ubuntu`.)

**2. Inside Ubuntu:**
```bash
apt update && apt install -y curl git nano unzip ffmpeg python3 python3-venv fonts-noto-core
curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
apt install -y nodejs
npm i -g pm2

git clone https://github.com/YOUR_USERNAME/YOUR_REPO.git nexo
cd nexo
npm install --omit=dev
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
cp .env.example .env
nano .env
```
A private repository asks for your GitHub username and a personal access token as the password.

**3. In `.env` set:**
```
MONGODB_URI=mongodb+srv://...your Atlas string...
BOT_OWNER_NUMBER=947XXXXXXXX
PAIRING_NUMBER=947YYYYYYYY
PYTHON_BIN=/root/nexo/.venv/bin/python
```
`PAIRING_NUMBER` is the bot's own WhatsApp number. In Atlas, allow your connection under *Network Access*.

**4. Start and link:**
```bash
npm start
```
Enter the printed code in WhatsApp: *Linked devices > Link a device > Link with phone number instead*.
After `connection.open` appears, press Ctrl+C and run with automatic restart:
```bash
pm2-runtime start ecosystem.config.cjs
```
Keep Termux open. To start again later:
```bash
termux-wake-lock
proot-distro login ubuntu
cd nexo && pm2-runtime start ecosystem.config.cjs
```
Set Termux's battery usage to **Unrestricted** in Android settings, or Android may stop the bot.
A phone is fine for testing and small groups; use a VPS for 24/7 use.

## Run on a Linux VPS (Ubuntu)

```bash
sudo apt update && sudo apt install -y ffmpeg python3 python3-venv git fonts-noto-core
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs
sudo npm i -g pm2

git clone <your-repo> nexo && cd nexo
npm install --omit=dev
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
cp .env.example .env && chmod 600 .env
nano .env
```

In `.env` set at least:
- `MONGODB_URI` (Atlas connection string, or a local server)
- `BOT_OWNER_NUMBER` (example `94771234567`)
- `PYTHON_BIN` to the full path of `.venv/bin/python`
- `OPENAI_API_KEY` if you want AI and `.translate`

`fonts-noto-core` lets Sinhala group names render on the welcome image.

For a local MongoDB, follow the official MongoDB install guide for your Ubuntu version and enable authentication.

## First run (scan the QR)

```bash
npm start
```
On the phone: WhatsApp > Linked devices > Link a device. Wait for the `connection.open` log line, press Ctrl+C, then:

```bash
pm2 start ecosystem.config.cjs
pm2 save && pm2 startup     # run the command it prints
pm2 logs nexo
pm2 install pm2-logrotate
```

Add the bot number to a group and **make it an admin**.

## Uploading to GitHub
`.gitignore` protects `.env` and `session/` only with Git. **The GitHub web uploader ignores it**, so never drag
those into the browser. Anyone with `session/` can control the WhatsApp account.

## Roles
| Role | Who | Can |
|---|---|---|
| Owner | `BOT_OWNER_NUMBER`, and commands typed on the linked phone | Everything, including backup and restore |
| Admin | WhatsApp group admins | Group, member, moderation, welcome settings |
| Moderator | Added with `.addmod` | Warn, mute, unmute, delete |
| Member | Everyone else | General, utility, download, AI |

## Commands
Send `.help` for the menu and `.help <command>` for usage.

Extra commands beyond the original list: `.setrules .addmod .delmod .mods .rep .setwarn .setflood .allowlink
.badword .antibot .aispam .logs .restore .ai .summarize .explain .aiclear .groupai`.

All security filters start **off**; turn each on per group. Admins and moderators are exempt.

## How some features really work
| Feature | Behaviour |
|---|---|
| `.mute`, `.slowmode` | WhatsApp has no per-member mute or slow mode here; the bot deletes the messages. Needs admin. |
| `.ban` | Removes the member and removes them again if they rejoin while the bot is online. |
| `.purge` | Only messages the bot saw since it last started (up to 200 per chat). |
| `.add` | Privacy settings can block adding; send the invite link instead. |
| `.antibot` | A simple heuristic (link within 2 minutes of joining). It alerts admins and cannot truly detect bots. |
| `.level` | 10 XP per message, at most once a minute. |
| `.restore` | Adds and overwrites records; it does not delete newer ones. Backups are not encrypted. |

## Not supported
- Interactive buttons and list menus (unreliable on unofficial clients; `.help` is plain text).
- Live streams, playlists, DRM or login-only media. Only download content you have the right to save.
- Official WhatsApp Cloud API.
- Messages sent while the bot was offline are ignored.

## Privacy and cost
- Message text is not saved to MongoDB, except AI conversations (deleted after 7 days) and the text of
  schedules, reminders and auto replies. Recent messages are held in memory for `.purge` and `.summarize`.
- AI features send text to OpenAI. Phone numbers and e-mail addresses are masked on a best-effort basis.
- Anyone who messages the bot privately can use AI (5 requests a minute each). There is no global spending cap,
  so set a budget limit in your OpenAI account.
- Moderation logs are kept 90 days, download history 30 days.

## Downloader security
URLs are validated in Node, and the Python service refuses non-public addresses on every connection it makes,
including redirects. If yt-dlp hands a stream to FFmpeg, that connection is outside this check, so also block the
bot's user from reaching private networks with a firewall. Proxy variables are ignored by the downloader.

Keep yt-dlp current, since sites change often:
```bash
.venv/bin/pip install -U "yt-dlp[default]" && pm2 restart nexo
```
Some sites (YouTube especially) block VPS IP addresses and ask for a login. The bot reports that and does not bypass it.

## Testing
```bash
npm install
TEST_MONGODB_URI=mongodb://127.0.0.1:27017/nexo_test npm test
```
**Use a throwaway database: the tests delete its data.** They also need FFmpeg, `python3` with yt-dlp, and port access on localhost.

### What was and was not tested
Tested automatically: every command's handler with a **simulated WhatsApp socket** and real MongoDB 8;
Baileys message building; yt-dlp + FFmpeg against a local test file; stickers; queue, timeout, URL blocking.

**Not tested** (check these yourself):
- [ ] The PC steps, especially on Windows and macOS
- [ ] The Android (Termux) steps and pairing-code login
- [ ] QR login, session reuse after restart, reconnect after a network drop
- [ ] `.kick .add .promote .demote .ban` in a real group
- [ ] `.open .close .lock .unlock .setname .setdesc .setpp .grouplink .resetlink`
- [ ] `.delete .purge .mute .antilink` (including an edited-in link)
- [ ] Welcome and goodbye on a real join and leave
- [ ] `.sticker` and `.toimg` with media sent from a phone
- [ ] `.video` and `.song` from YouTube, TikTok, Facebook, Instagram, X, Reddit; playback on the phone
- [ ] `.ai .translate .summarize` with a real OpenAI key
- [ ] `.weather` and `.shorturl` against the live services
- [ ] PM2 restart and startup on the VPS

## Troubleshooting
| Problem | Fix |
|---|---|
| Exit code 78 (logged out) | Delete `session/`, run `npm start`, scan again |
| Exit code 79 | Another copy is using the session; stop it |
| "Make me a group admin first" | Promote the bot number |
| Owner commands denied | Check `BOT_OWNER_NUMBER` has the country code and no `+` or leading 0 |
| Downloads fail | Update yt-dlp, check `PYTHON_BIN`, `ffmpeg -version`, `node -v` (22+) |

## Layout
```
index.js, config.js, ecosystem.config.cjs
src/commands/    one folder per category
src/handlers/    message and command dispatch
src/events/      connection, group participants
src/middleware/  security filters
src/services/    permissions, moderation, downloader, AI, scheduler, media
src/database/    models, settings cache, backup
python/          yt-dlp service
test/
```
