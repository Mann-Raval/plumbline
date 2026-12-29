# Free deployment (no credit card, no server to manage)

This puts the app on the internet for **$0** using three free services:

| Service | What it does | Free plan (checked Dec 2026, but plans change) |
|---|---|---|
| **MongoDB Atlas** | stores users and reports | 512 MB, no card needed |
| **Render** | runs the app (API + website in one service) | 512 MB RAM, sleeps after 15 minutes without visitors, 750 hours a month |
| **Google AI Studio** | the Gemini AI | your API key (free quota applies) |

```
Visitor ──https──► Render (one service: the API, which also serves the website) ──► MongoDB Atlas
                                      └──────────────────────────────────────────► Gemini
```

Why one service? The login cookie only works when the website and the API share one address, so the API
serves the built website itself. There is no Redis on the free plan: the app uses its built-in in-process job
queue (the code switches automatically when `REDIS_URL` is empty).

**What is different from the full production setup (`docs/DEPLOY.md`):**

- The service **sleeps** when nobody visits. The first visit after a quiet period takes about a minute to wake up.
- **PDF resume download is switched off** (Chrome needs more memory than 512 MB). The button explains this.
- Smaller limits: 5 reports per user per day and 100 in total per day (change them in `render.yaml`).

All of this is fine for a portfolio demo.

---

## Step 0: Make sure your code is on GitHub

In your project folder:

```
git status          # should say "nothing to commit, working tree clean"
git push
```

Open your repository on github.com and check that the files `render.yaml` and `Dockerfile` are there. If they
are not, you have not committed or pushed them yet: `git add -A`, `git commit -m "free hosting"`, `git push`.

## Step 1: Get a free Gemini API key

Go to https://aistudio.google.com/apikey, sign in and create a key. Keep it private.

## Step 2: Create a free database (MongoDB Atlas)

1. Sign up at https://www.mongodb.com/cloud/atlas (a Google or GitHub login is fine).
2. Create a **free** cluster. Pick a region close to you (for example Mumbai or Singapore).
3. **Database Access** > add a database user. Choose a username and a password made of **letters and numbers only**
   (special characters break the connection address). Write them down.
4. **Network Access** > Add IP Address > **Allow access from anywhere** (`0.0.0.0/0`). Render's free plan has no
   fixed address, so this is needed. Your password and the encrypted connection are what protect the data, so
   do not put anything sensitive in a demo.
5. **Connect** > Drivers > copy the connection string. It looks like
   `mongodb+srv://myuser:<password>@cluster0.abcde.mongodb.net/?retryWrites=true&w=majority`.
   Replace `<password>` with your password and add the database name after `.net/`:
   `mongodb+srv://myuser:MyPassword123@cluster0.abcde.mongodb.net/interview-prep?retryWrites=true&w=majority`.
   This whole line is your `MONGO_URI`.

## Step 3: Deploy on Render

1. Sign up at https://render.com with your GitHub account.
2. **New** > **Blueprint**. Connect your GitHub repository (`interview-prep-ai`) and pick the `main` branch.
   Render reads `render.yaml` and shows one service, `interview-prep-ai`, on the **Free** plan.
3. It asks for two values: paste your `MONGO_URI` (step 2) and your `GOOGLE_GENAI_API_KEY` (step 1).
   `JWT_SECRET` is created for you.
4. Click **Apply**. The first build takes about 5 to 10 minutes. Watch the logs.
5. When it says **Live**, open the address shown (like `https://interview-prep-ai.onrender.com`).

## Step 4: Check it works

- Open `https://YOUR-ADDRESS/health`. You want `"status":"ok"` and `"db":"ok"` (Redis says `disabled`: that is correct).
- Create an account, upload a resume, make a report, watch the progress page turn into the report.
- Log out and in again.

## Step 5: Put the link in your README

In `README.md`, replace "add your link here" with your address, commit and push. Add a screenshot too.

---

## Good to know

- **Waking up:** the first request after 15 quiet minutes takes about a minute. If you send the link to a
  recruiter, open it yourself first. A free uptime monitor (for example UptimeRobot) that requests `/health`
  every 5 minutes keeps it awake; 750 free hours cover one service running all month.
- **Reports in progress when it restarts:** the app puts interrupted reports back in the queue on startup.
- **Cost protection:** the limits in `render.yaml` cap the number of AI calls. Lower them if you like, then
  Render redeploys on its own after you push.
- **Updating:** `git push` to `main`. Render rebuilds automatically.
- **Turning PDFs on:** needs a paid instance with enough memory and `docker build --build-arg INSTALL_CHROMIUM=true`.
  You can leave this off.

## If something goes wrong

| You see | What to do |
|---|---|
| Build fails | Open the build log in Render and read the last red lines. Send them to me. |
| Logs say `MongooseServerSelectionError` or "timed out" | Atlas is blocking Render: check step 2.4 (`0.0.0.0/0`). Wait a minute after changing it |
| Logs say "bad auth" or "Authentication failed" | Wrong username or password in `MONGO_URI`. Use letters and numbers only, and remember to replace `<password>` |
| Logs list problems with settings, then stop | The app checks its settings at start. The message names the one that is wrong. Fix it under Render > Environment |
| Page is blank or shows an error | Open the browser console (F12) and send me the red messages |
| Very slow first load | It was asleep. Wait a minute |
| Reports fail with "AI service is busy" | Gemini's free quota. Try again later |

## No hosting at all? Make a demo video instead

A 1 to 2 minute screen recording is a good substitute. On Windows press `Win + G` (Xbox Game Bar) or use OBS
Studio (free): register, upload a resume, show the progress page, the finished report, delete a report. Upload
it to YouTube as "unlisted" and put the link and a few screenshots at the top of the README.
