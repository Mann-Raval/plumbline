# Renaming the product

The name is kept in a few places on purpose, so a rename takes about ten minutes.
A test (`Backend/tests/unit/brand.test.js`) fails if any of the places below disagrees, so you cannot forget one.

## Change these

| File | What to change |
|---|---|
| `frontend/src/config/brand.js` | `BRAND_NAME` (used by the logo, header, footer and landing page) |
| `Backend/src/config/brand.js` | `APP_NAME` (used in messages from the API) |
| `frontend/index.html` | the `<title>` |
| `frontend/public/site.webmanifest` | `name` and `short_name` |
| `README.md` | the first heading |
| `render.yaml` | `name:` (this becomes the free web address, for example `plumbline.onrender.com`) |
| `frontend/package.json`, `Backend/package.json` and their `package-lock.json` | the `name` field |
| `docs/DEPLOY.md`, `docs/FREE-DEPLOY.md` | the repository name in the commands |

Then rename the GitHub repository (Settings > General > Repository name). GitHub keeps redirecting the old
address, so existing links and clones keep working. Update your local remote with
`git remote set-url origin https://github.com/YOUR-NAME/NEW-NAME.git`.

## Leave these alone (they are technical names, not branding)

- The database name `interview-prep` in `MONGO_URI`: changing it makes the app look at an empty database.
- The `interview-prep-theme` key in the browser's saved settings: changing it forgets everyone's light/dark choice.
- The Docker Compose project name in `docker-compose.prod.yml`: changing it creates new, empty data volumes.

## Check before you commit

```
cd Backend && npm test
cd ../frontend && npm run build
```
