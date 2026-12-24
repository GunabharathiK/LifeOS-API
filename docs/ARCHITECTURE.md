# My Life Organizer: Architecture

A private, single-owner web app. One task engine, one calendar, one reminder engine and one Smart Upload
service are shared by every module.

## 1. Shape of the system

```
LifeOS-UI (React 18 + Vite PWA) ──HTTPS, HTTP-only cookie──> LifeOS-API (Express) ──> MongoDB (replica set)
        ▲                                                    │
        └──────── Web Push (service worker) ◄── scheduler ───┤
                                                             └── private file storage + OCR worker
```

The API, scheduler and OCR worker run in one Node process by default. The background work can be moved to
its own process (`RUN_WORKERS=false` on the API, `npm run worker` elsewhere). All job claiming is atomic,
so running more than one worker is safe.

## 2. Folder structure: a modular monolith

One server process and one web app, each in its own repository and built from self-contained modules. Both sides use the same layers
and the same module names, so a feature is found in the same place on each side.

```
LifeOS-API/
  src/
    server.js        starts and stops the process
    app/             puts modules together: app.js (HTTP), scheduler.js (background), modules.js (the list)
    modules/<name>/
      index.js       PUBLIC INTERFACE: the only file other modules may import
      module.js      what the app layer needs: { name, path, router, search?, dashboard?, onUserCreated?, tick? }
      routes.js      HTTP only: validate, call the service, reply
      schemas.js     input validation (Zod)
      service.js     business rules
      model.js       database collections, private to the module
      (others)       focused logic, such as finance/ledger.js, tasks/recurrence.js, documents/extract/
    shared/          errors, validation, CRUD factory, event bus, dates
    config/          environment, database connection, logging
  test/              modules/ (features), system/ (architecture, security, volume), support/, fixtures/
  docs/              this file, API.md, DEPLOYMENT.md, MY-FILES.md, VAULT.md

LifeOS-UI/src/
  main.jsx, sw.js    browser entry and service worker
  app/               app.jsx (routes), modules.js (the list), layout/ (menu, search, quick add)
  modules/<name>/
    index.js         PUBLIC INTERFACE: the only file other modules may import
    module.js        menu label, icon, path and page
    pages/           one file per screen
    components/      pieces used by those screens
    data.js          options, form fields and API hooks
    <name>.test.jsx
  shared/            components/ (UI kit, forms, charts) and lib/ (API client, dates, money, module lookup)
  test/              test helpers

LifeOS-UI/e2e/       browser journeys through the production build, using the API beside it
```

A module has only the files it needs. For example, `calendar` has no `model.js` because it stores nothing,
and a module nobody else uses has no `index.js`. Client menu names that differ from the folder: Daily Planner is `tasks`,
Night Routine is `routines`, Outfit Planner is `wardrobe` and Smart Upload is `documents`.

### Module rules

1. Dependencies point one way: server/main → app → modules → shared → config.
2. A module imports another module only through its `index.js`. Models, routes and internal files stay private.
3. Modules never depend on each other in a circle. To react to another module, listen on the event bus (`shared/bus.js`).
4. The app layer uses only `index.js` and `module.js`.

These rules are tests, not just advice: `test/system/architecture.test.js` and
`LifeOS-UI/src/app/architecture.test.js` fail and name the offending import.

### Adding a module

1. Server: create `modules/<name>/` with `module.js` and `routes.js`, then add it to `src/app/modules.js`.
2. Client: create `modules/<name>/` with `module.js` and a page, then add it to `LifeOS-UI/src/app/modules.js`.

## 3. Key design decisions

| Topic | Decision | Reason |
|---|---|---|
| Calendar | The calendar has no data of its own; it is a view over the task engine | Every scheduled thing is a task, so it can't appear twice |
| Linked records | `tasks.source = {module, recordId, key}` with a unique index | An interview edit updates its one entry instead of adding another |
| Recurrence | The series is stored once; occurrences are computed; only exceptions and results are stored in `taskOccurrences` | Unlimited repeats, and history survives edits |
| Editing a series | *this* = occurrence override; *future* = split the series; *all* = edit the series | Completed occurrences keep a snapshot of title and time |
| Time | Schedules are wall-clock (`YYYY-MM-DD` + `HH:mm`) in the user's timezone. Every real instant (created, completed, reminder fired) is a UTC `Date` | "Sunscreen at 08:00" must stay at 08:00 if the timezone changes |
| Files | One `files` module stores everything. Other modules keep file ids (`attachments`, `photoId`), never copies. A Drive file gets a small reference record, so it can be attached the same way | One place for access checks, and no duplicates |
| Google Drive | A separate `drive` module holds the sign-in, tokens and Google calls. `files` merges both places page by page and stores no copy of the Drive list | Drive stays the only truth about Drive files |
| Sign-in return | Google returns to a page of the app, which posts the code to the API | The session cookie is `SameSite=Strict`, so it is not sent on a redirect from Google |
| Money | Integers in minor units (paise), in the database and the API | No floating-point drift |
| Balances | Stored on the account; changed only inside a MongoDB transaction with the ledger entry | Transfers are atomic. A rebuild-from-ledger check is provided |
| Duplicate money entries | Unique `idempotencyKey` (form submission, recurring date, receipt, shopping item) | A retry or double-click can't post twice |
| Reminders | Backend scheduler and unique `dedupeKey`; delivered in-app and by Web Push | Works with the browser closed. Browser timers do not |
| Job queue | Mongo-backed with atomic leases, instead of Redis + BullMQ | One less service for a single-user app. The queue is behind an interface |
| OCR | `tesseract.js` with bundled English data, `sharp` preprocessing, `pdfjs` for PDFs | Free, local, no system install |
| AI extraction | Off unless configured, and used only when the person presses "Read with AI"; the rules engine always runs | Never mandatory |
| Shopping and money | Buying an item never creates an expense by itself. If asked, the expense uses the key `shopping:<item>` | One purchase, at most one expense |
| Reports | Computed from the task, habit, career, food and finance records on request; nothing is stored | Figures can't drift from the data |
| Offline | Only the app shell is cached; private data and changes need the server | No stale private data on the device, and nothing pretends to be saved |
| Files | Private directory outside any web root, random names, type checked from file content, served only through an authenticated route | No public URLs |

## 4. Security

- bcrypt password hashes. JWT in an HTTP-only, SameSite=Strict cookie. Tokens are revoked by a per-user version number.
- Registration closes after the first account unless `ALLOW_REGISTRATION=true`.
- Mutating requests need a custom header and an allowed Origin (CSRF defence on top of SameSite).
- Helmet, CORS allow-list, rate limits (stricter on auth and uploads), body size limits.
- Every body, query and id is validated with Zod; every query is scoped by `userId`.
- Uploaded files are never executed; they are served with `nosniff` and a sandbox CSP.
- OCR text, passwords and tokens are never logged. Finance fields that look like PINs, CVVs or full card numbers are rejected,
  and the same patterns are masked in recognised text before it is stored. The original image is kept unchanged.
- Vault contents are encrypted in the browser with a separate master password; the server can't read them ([VAULT.md](VAULT.md)).
- CSV exports neutralise text that a spreadsheet would run as a formula.

## 5. Database

Every document has `userId`, `createdAt` and `updatedAt`. Main indexes:

| Collection | Holds | Indexes beyond `userId` |
|---|---|---|
| users | profile, preferences, timezone | unique phone |
| passkeys | public keys for fingerprint and face login | unique credential |
| passkeyChallenges | one-time login challenges, deleted when used or after 5 minutes | unique challenge |
| categories | task, income and expense categories | unique (user, kind, parent, name) |
| tasks | one-off tasks and recurring series | (user, date); unique (user, source) |
| taskOccurrences | completion, skip and per-date overrides | unique (task, date); (user, date) |
| routines | beauty and night routines with steps | (user, module) |
| jobApplications, interviews, assessments | career | (user, status), (user, date), (user, companyKey) |
| recipes, mealPlans, pantryItems | food | (user, date) |
| wardrobeItems, outfits, outfitPlans | wardrobe | unique (user, date) on plans |
| beautyProducts | products, expiry | (user, expiryDate) |
| habits, habitLogs | habits | unique (habit, date) |
| accounts | balances | (user, status) |
| transactions | ledger | (user, date); unique (user, idempotencyKey) |
| budgets | one per month | unique (user, month) |
| savingsGoals | goals and contributions | |
| recurringTransactions | templates | (user, nextDate) |
| shoppingItems | lists and wishlist | (user, status, list) |
| notifications | in-app log and snooze state | unique (user, dedupeKey); (status, snoozedUntil) |
| pushSubscriptions | browser endpoints | unique endpoint |
| uploadedDocuments | file metadata, status | (user, sha256) |
| extractedRecords | OCR text, fields, confidence | unique document |
| documentProcessingJobs | OCR queue | (status, runAfter) |
| notes | question library, notes | (user, kind) |
| activities | audit history | (user, createdAt) |
| vault_settings, vault_records, vault_categories, vault_audit_logs | encrypted vault, see [VAULT.md](VAULT.md) | unique user on settings; (user, updatedAt); (user, createdAt) |

`taskOccurrences`, `outfits`, `pantryItems`, `shoppingItems` and `activities` are additions to the original list.

## 6. Phase plan

| Phase | Delivers | Gate before moving on |
|---|---|---|
| 1 Foundation | workspace, auth, layout, UI kit | auth/API tests, browser check on desktop and mobile |
| 2 Task engine | tasks, recurrence, categories, calendar | recurrence and scope-edit tests |
| 3 Dashboard, notifications | aggregation, scheduler, push, PWA base | reminder dedupe/snooze tests |
| 4 Career | applications, interviews, assessments, questions | calendar sync tests |
| 5 Lifestyle | beauty, food, outfits, night, habits | module and streak tests |
| 6 Finance | accounts, ledger, budgets, savings, recurring | balance, transfer and concurrency tests |
| 7 Smart Upload | storage, OCR, extraction, review, linking | OCR on real images, duplicate tests |
| 8 Shopping, reports | lists, expense link, analytics, CSV | report maths tests |
| 9 Finalization | offline, security pass, E2E, docs | full regression |

All nine phases are built. See [API.md](API.md) and [DEPLOYMENT.md](DEPLOYMENT.md).
