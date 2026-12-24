# API

Base path `/api`. JSON in and out, except uploads (multipart) and exports (CSV).

## Conventions

- **Sign-in:** an HTTP-only cookie set by login. Everything except `/health`, `/auth/status`, `/auth/login`,
  `/auth/register` and `/auth/logout` needs it.
- **Changes** (POST, PUT, PATCH, DELETE) need the header `X-Requested-With: mlo`, and an allowed `Origin` if one is sent.
- **Dates** are `YYYY-MM-DD` and **times** `HH:mm`, in the person's timezone. **Money** is whole paise: ₹12.50 is `1250`.
- **Records belong to one person.** Someone else's id returns 404.
- **Errors:** `{ "error": { "code", "message", "details": [{ "field", "message" }] } }` with 400, 401, 403, 404,
  409, 413, 429 or 500.

**CRUD** below means `GET /`, `POST /` (201), `GET /:id`, `PATCH /:id` (only the fields sent) and `DELETE /:id` (204).
Exact fields are the Zod schemas in each server module's `schemas.js`, which also produce the errors.

## Account

| Request | Purpose |
|---|---|
| `GET /auth/status` | Whether registration is open, and whether any device has fingerprint login |
| `POST /auth/register`, `POST /auth/login` | `{ name?, phone, password }` |
| `POST /auth/logout`, `POST /auth/logout-all` | This device, or every device |
| `GET /auth/me`, `PATCH /auth/me` | Profile, timezone and preferences |
| `POST /auth/passkeys/login/start`, `POST /auth/passkeys/login` | Log in with a fingerprint or face |
| `GET /auth/passkeys`, `DELETE /auth/passkeys/:id` | Devices with fingerprint login |
| `POST /auth/passkeys/start`, `POST /auth/passkeys` | Add this device; `start` needs `{ password }` |
| `POST /auth/password` | `{ currentPassword, newPassword }`; signs out other devices |

## Tasks, calendar and overview

| Request | Purpose |
|---|---|
| `GET /tasks?from&to&category&module&status&q` | Every occurrence between two dates. `id` is `taskId:date` |
| `GET /tasks/overdue` | Unfinished one-off tasks and today's late ones |
| `POST /tasks` | Task or event, with `recurrence`, `reminders` (minutes before) and `checklist` |
| `PATCH /tasks/:taskId?scope=this\|future\|all&date=` | Edit one occurrence, this and later ones, or all |
| `DELETE /tasks/:taskId?scope&date` | The same scopes |
| `PUT /tasks/:taskId/status` | `{ date, status: pending\|completed\|skipped }` |
| `PUT /tasks/:taskId/checklist` | `{ date, itemId, done }` |
| `GET /calendar?from&to` | The same entries for the calendar, up to 100 days |
| `GET /dashboard` | Today, next, overdue, and a part from each module |
| `GET /search?q` | Search every module |
| `GET /activity` | Recent changes |
| `/categories` | CRUD, `?kind=task\|income\|expense` |

## Notifications

| Request | Purpose |
|---|---|
| `GET /notifications`, `POST /notifications/read-all` | The notification center |
| `POST /notifications/:id/action` | `{ action: read\|dismiss\|complete\|snooze, minutes? }` |
| `POST /notifications/snooze-task` | `{ taskId, date, minutes }` |
| `GET`, `POST`, `DELETE /notifications/push` | Public key, add this browser, remove it |
| `POST /notifications/push/test` | Send a test notification |

## Career

`/career/applications` (`?q&status`), `/career/interviews` and `/career/assessments` (`?applicationId`) are CRUD.
Dated records keep one calendar entry in step. `GET /career/applications/:id/detail` adds everything linked to it.
`/notes` is CRUD for the question library and notes (`?kind&q`).

## Beauty, night, food, outfits and habits

| Request | Purpose |
|---|---|
| `/beauty/products` | CRUD; expiry dates create reminders |
| `/routines` | CRUD, `?module=beauty\|night`; `POST /routines/starters` adds example routines. `extraTimes` holds up to 5 more times for the same day; each gets its own planner entry |
| `/food/recipes`, `/food/meals`, `/food/pantry` | CRUD |
| `GET /food/week?from&to`, `GET /food/grocery?from&to` | Planned meals; ingredients added up |
| `POST /food/meals/repeat` | `{ week }`; copies the week before |
| `/wardrobe/items`, `/wardrobe/outfits` | CRUD |
| `GET /wardrobe/plans`, `PUT` and `DELETE /wardrobe/plans/:date` | Outfit for a date |
| `PUT /wardrobe/plans/:date/worn`, `GET /wardrobe/worn`, `POST /wardrobe/plans/repeat` | Wear history and repeating |
| `/habits` | CRUD |
| `GET /habits/overview`, `GET /habits/:id/days?from&to` | Streaks; one habit's days |
| `PUT /habits/:id/log` | `{ date, count, skipped }` |

## Finance

| Request | Purpose |
|---|---|
| `GET /finance/overview?month` | Balances, budget, upcoming and recent |
| `/finance/accounts` | CRUD; `POST /:id/rebuild` recalculates a balance from its entries |
| `GET /finance/transactions` | Filters and pages |
| `POST /finance/transactions` | Income, expense or transfer. Repeating an `idempotencyKey` returns the first entry (200). A likely repeat returns 409 `POSSIBLE_DUPLICATE` unless `allowDuplicate` is true |
| `GET`, `PATCH`, `DELETE /finance/transactions/:id` | One entry; balances follow |
| `GET`, `PUT /finance/budgets/:month`, `POST /finance/budgets/:month/copy` | Monthly budget; copy the month before |
| `/finance/recurring` | CRUD; `POST /:id/post` records one due date |
| `/finance/goals` | CRUD; `POST /:id/contributions` adds or withdraws |
| `GET /finance/reports?from&to` | Totals, months, categories, budgets, goals |

## Shopping

| Request | Purpose |
|---|---|
| `/shopping` | CRUD, `?list=grocery\|skincare\|clothing\|household\|wishlist&status=needed\|purchased&q` |
| `POST /shopping/:id/purchase` | `{ actualPrice?, purchaseDate?, expense? }`. An expense is created only when `expense: { accountId, categoryId }` is sent, and only once |
| `POST /shopping/:id/undo` | `{ removeExpense }`; back on the list |
| `POST /shopping/from-meals` | `{ from, to }`; adds what planned meals need |

## Reports

`GET /reports?from&to` returns tasks (daily, weekly, monthly, by category), habits, career and food, up to 400 days.
`GET /reports/export/:section?from&to` downloads CSV for `tasks`, `habits`, `career`, `food` or `finance`; amounts are in rupees.

## Files and Smart Upload

| Request | Purpose |
|---|---|
| `POST /files` | Multipart field `files`, for attaching in a form. Accepts every My Files type, checked by content |
| `GET /files/:id`, `GET /files/:id/content` | Details, and the file itself, for its owner only |
| `POST /documents` | The same upload, plus an optional `hint` type; reading starts in the background |
| `GET /documents?status&q`, `GET /documents/types` | History; the kinds of document and their fields |
| `GET /documents/:id`, `GET /documents/:id/as/:type` | Review data; the same text read as another type |
| `POST /documents/:id/save` | `{ type, values, allowDuplicate }`; creates the record. Nothing is created before this |
| `POST /documents/:id/reject`, `POST /documents/:id/retry` | Reject; read again (`{ ai: true }` uses the AI reader if set up) |
| `DELETE /documents/:id` | Delete the upload |

## My Files

`source` is `lifeos` or `google_drive`. Every item has `can`, which lists what is allowed.

| Endpoint | Notes |
|---|---|
| `GET /files/items` | One list over both places. `source, view (all, recent, starred, shared, trash), kind, q, folderId, from, to, tag, category, foldersOnly, sort, dir, cursor, limit`. If Drive fails, LifeOS files are still returned and `sources` says why |
| `GET, PATCH, DELETE /files/items/:source/:id` | Details with where the file is used; rename, move, star, tag; permanent delete, only from the trash |
| `POST /files/items/:source/:id/copy`, `/trash`, `/restore` | |
| `GET /files/items/:source/:id/preview`, `/content` | Readable text or tables; the file itself (`download=true`, and `as=pdf\|office` for Google's own formats) |
| `POST /files/uploads`, `PUT /files/uploads/:id/content`, `POST /files/uploads/:id/cancel`, `GET /files/uploads` | Announce, send, cancel, history. 409 `DUPLICATE_FILE` can be resent with `allowDuplicate=true` |
| `GET, POST /files/folders`, `PATCH, DELETE /files/folders/:id`, `POST /files/folders/suggested` | LifeOS folders. Deleting one moves its files to the trash |
| `POST /files/import` | Copies a Drive file into LifeOS. The original stays |
| `POST /files/references` | Gives a Drive file an id that can go in `attachments` |
| `DELETE /files/trash` | Empties the LifeOS trash, except files still in use |
| `GET /files/overview`, `/files/settings`, `/files/tags`, `/files/:id/thumbnail` | |
| `GET, DELETE /drive` | Connection state; disconnect |
| `POST /drive/connect`, `/drive/connect/finish` | Starts Google sign-in (`access`: `read` or `write`); finishes it with `code` and `state` |
| `GET /drive/quota`, `/drive/count`, `/drive/folders/:id/path` | |
| `POST /documents/from-file` | Reads a stored file with Smart Upload |

## Password & Secrets Vault

`/vault` stores encrypted blobs only and needs its own unlock. See [VAULT.md](VAULT.md#api).
