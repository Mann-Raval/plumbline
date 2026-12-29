# Deploying Interview Prep AI to a server

> **Looking for the free option?** Use [`FREE-DEPLOY.md`](FREE-DEPLOY.md). This page is the heavier route for
> your own server (it costs money and takes more time). You do not need it to have a live demo.

This guide puts the whole app on **one Linux server** with automatic HTTPS, so anyone can open a link.
You do not need to be a Linux expert: every command is here. Plan for 1 to 2 hours the first time.

## What you are building

```
 Internet ── https ──► Caddy ──┬── /api/*, /health ──► API ──┬──► MongoDB   (data)
 (80, 443)   (free HTTPS)      │                             └──► Redis     (job queue, rate limits)
                               └── everything else ──► Web (the React site)         ▲
                                                                  Worker ───────────┘ (talks to Gemini)
```

- **Only Caddy is open to the internet.** MongoDB, Redis, the API and the worker live on a private Docker network
  and publish no ports, so nobody can reach them directly.
- **One address for everything** (`https://your-site/` and `https://your-site/api/...`). The login cookie only
  works when the website and the API share an address, so this is why we do not host them separately.
- **HTTPS is automatic.** Caddy asks Let's Encrypt for a free certificate and renews it. The login cookie is
  marked `Secure` in production, so it only works over HTTPS.

## Before you start

- [ ] All your code is committed and pushed to GitHub (`git add -A`, `git commit`, `git push`). The server will
      download the code from there.
- [ ] You have your Gemini API key.
- [ ] In Google's console for your API key, set a **spending limit or budget alert** if the options allow it.
      The app has its own caps (below), but a second safety net is good.

## Step 1: Get a server

Any Ubuntu **24.04 (or 22.04)** server works. Use **2 GB of RAM or more** (1 GB can work with swap, but
generating PDF resumes uses real memory). 20 GB of disk is plenty. Providers such as DigitalOcean, Hetzner,
AWS Lightsail and Oracle Cloud all offer this; prices and free offers change, so check them yourself.

When creating it, add your **SSH public key** (so you can log in without a password) and note the server's
**public IP address**, for example `203.0.113.10`.

## Step 2: Get a web address that points at the server

Pick one:

- **You own a domain:** add an `A` record, for example `interview.example.com` pointing to the server's IP.
- **No domain (fine for a demo):** use a free name that includes your IP. Turn `203.0.113.10` into
  `203-0-113-10.sslip.io`. It resolves to that IP automatically. If the certificate step fails (that shared
  name can hit Let's Encrypt limits), use a free `yourname.duckdns.org` address or buy a cheap domain.

Check it works from your laptop: `ping interview.example.com` should show your server's IP.

## Step 3: Prepare the server (once)

Log in: `ssh root@203.0.113.10` (some providers use `ubuntu@` instead of `root@`). Then:

```bash
curl -fsSL https://raw.githubusercontent.com/Mann-Raval/interview-prep-ai/main/deploy/bootstrap-ubuntu.sh | sudo bash
```

This installs Docker, turns on a firewall that only allows SSH, 80 and 443, adds automatic security updates and
fail2ban (blocks people who guess SSH passwords), and adds a swap file on small servers. Read the script first
if you like; it is short.

## Step 4: Download the project

```bash
git clone https://github.com/Mann-Raval/interview-prep-ai.git
cd interview-prep-ai
```

## Step 5: Write the settings file

```bash
cp .env.production.example .env
```

Make four random secrets (run this command four times and keep the results):

```bash
openssl rand -hex 32
```

Open the file with `nano .env` and fill in:

| Setting | What to put |
|---|---|
| `SITE_ADDRESS` | Your web address from step 2, **without** `https://` |
| `JWT_SECRET` | a random value |
| `MONGO_PASSWORD` | another random value |
| `REDIS_PASSWORD` | another random value |
| `GOOGLE_GENAI_API_KEY` | your Gemini key |
| `AI_PRICE_INPUT_PER_M`, `AI_PRICE_OUTPUT_PER_M` | optional: prices from Google's pricing page, to see costs in `npm run stats` |

Save with `Ctrl+O`, `Enter`, then `Ctrl+X`. This file holds your secrets: it is already in `.gitignore`, never
commit it. If a required value is missing, the next step stops and tells you which one.

## Step 6: Start everything

```bash
docker compose -f docker-compose.prod.yml up -d --build
```

The first build takes several minutes (it installs Chrome for the PDF resumes). Then check:

```bash
docker compose -f docker-compose.prod.yml ps          # every service should say "healthy" or "running"
curl https://YOUR-ADDRESS/health                      # should show "status":"ok","db":"ok","redis":"ok"
```

If Caddy is still getting its certificate, wait a minute and try again. Watch it with
`docker compose -f docker-compose.prod.yml logs -f caddy`.

## Step 7: Try it like a user

Open `https://YOUR-ADDRESS`, create an account, make a report. Then log out and in again to confirm the login
cookie works.

**Content Security Policy:** the website is sent with a policy in *report-only* mode. Open the browser console
(F12) on every page and look for messages that start with "[Report Only]". If you see none, switch it on: in
`deploy/Caddyfile` rename `Content-Security-Policy-Report-Only` to `Content-Security-Policy`, then run
`docker compose -f docker-compose.prod.yml restart caddy`. If you do see messages, tell me what they say and we
will adjust the policy.

## Everyday operations

| Task | Command (run inside the project folder on the server) |
|---|---|
| See what is running | `docker compose -f docker-compose.prod.yml ps` |
| Read logs | `docker compose -f docker-compose.prod.yml logs -f api worker` |
| Update to the newest code | `./deploy/update.sh` |
| Run more workers | `docker compose -f docker-compose.prod.yml up -d --scale worker=2` |
| Usage and cost summary | `docker compose -f docker-compose.prod.yml exec api npm run stats` |
| Restart one service | `docker compose -f docker-compose.prod.yml restart api` |

## Backups

Your users' reports live in MongoDB. Back it up:

```bash
./deploy/backup.sh                       # writes backups/mongo-DATE.archive.gz, keeps 7 days
```

Run it every night: `crontab -e`, add the line (use your real path):

```
0 3 * * * /root/interview-prep-ai/deploy/backup.sh >> /root/backup.log 2>&1
```

**A backup on the same server is not a real backup**: if the server is lost, so are the backups. Copy the
`backups` folder elsewhere regularly, for example from your own laptop: `scp -r root@IP:interview-prep-ai/backups .`
Test a restore at least once: `./deploy/restore.sh backups/mongo-....archive.gz` (it asks you to type `yes`,
because it replaces the current data).

## Costs and abuse protection

Anyone can create an account, so the app limits itself:

- **Per user:** 3 reports a minute and 10 a day (`DAILY_REPORT_LIMIT`).
- **Everybody together:** 300 reports a day (`GLOBAL_DAILY_REPORT_LIMIT`). When it is reached, people see
  "daily capacity" until tomorrow.
- At your measured cost of about $0.0045 per report, 300 reports is roughly **$1.35 a day at most**. Lower the
  number in `.env` (then `docker compose -f docker-compose.prod.yml up -d`) if you want less.

## Security checklist

- [ ] SSH uses keys, not passwords (your provider did this if you added a key in step 1).
- [ ] `.env` is not in git: run `git status` in your laptop project and make sure no `.env` is listed.
- [ ] Firewall shows only 22, 80, 443: `sudo ufw status`.
- [ ] `https://YOUR-ADDRESS` shows a padlock, and `http://` redirects to `https://`.
- [ ] Nobody can reach the databases from outside: `nmap YOUR-IP` (or an online port scanner) shows only 22, 80, 443.
- [ ] Rotate secrets if they ever leak: change them in `.env`, then run `docker compose -f docker-compose.prod.yml up -d`.
      (Changing `JWT_SECRET` logs everyone out.)

## Monitoring

Add a free uptime monitor (for example UptimeRobot or Better Stack) that requests `https://YOUR-ADDRESS/health`
every few minutes and emails you when it fails.

## Troubleshooting

| What you see | Likely cause and fix |
|---|---|
| `set JWT_SECRET in .env` (or another name) | That value is missing from `.env` |
| `JWT_SECRET ... at least 32 characters` / `must start with https://` | The app's production safety check. Fix the value in `.env` |
| Browser says the certificate is invalid, Caddy logs show errors | The address does not point at the server yet, or ports 80/443 are blocked at your provider's firewall. Check step 2 and your provider's network settings |
| Site loads but login does not stick | You opened it over `http://`, or `SITE_ADDRESS` does not match the address in the browser |
| `/health` shows `"redis":"down"` or `"db":"down"` | `docker compose -f docker-compose.prod.yml logs redis mongo`. Usually a wrong password in `.env` after changing it: the databases keep their first password in their volume |
| Reports stay "queued" | The worker is not running: `docker compose -f docker-compose.prod.yml logs worker` |
| Containers killed, "out of memory" | Use a bigger server, or make sure swap is on: `swapon --show` |
| Everything slow or disk full | `df -h`; `docker system prune` removes unused images |

## Other ways to host it

You can also use managed platforms (Render, Railway, Fly.io) with MongoDB Atlas and a managed Redis. Two things
to know: the website and API must share one address (use the platform's rewrites or a proxy) or the login
cookie will not work across sites, and BullMQ talks to Redis often, so check how your Redis plan counts
commands. This repo's Docker files are written for the single-server route above.

## After you are live

- Put the link at the top of the README ("Live demo: ...") and add a screenshot or a short screen recording.
- Run `npm run stats` after some use and add the real numbers to the README.
