# LifeOS-API

The API, reminders and document reading of My Life Organizer. The web app is in **LifeOS-UI**.

My Life Organizer is a private web app for one person's day: tasks, calendar, career, beauty, food, outfits, night routine,
habits, shopping, money, reports, an encrypted password vault, and a Smart Upload that reads screenshots and PDFs on your own server.

- [Architecture](docs/ARCHITECTURE.md)
- [API](docs/API.md)
- [Password & Secrets Vault](docs/VAULT.md)
- [Deployment and backups](docs/DEPLOYMENT.md)
- [My Files: Google Drive and storage setup](docs/MY-FILES.md)

## Run it on your computer

You need Node.js 22.13 or later. MongoDB, Redis and Tesseract don't need to be installed.

```powershell
npm install
```
```powershell
npm run setup
```
```powershell
npm run dev
```

Then start LifeOS-UI the same way, open http://localhost:5173 and create your account. **Registration closes after the first account.**

`setup` writes `.env` with new secrets and never overwrites an existing one. `dev` starts a local
MongoDB (port 27018, data in `.data/mongo`) and the API (4000). The first start
downloads a MongoDB binary.

### Use your own MongoDB or Atlas

Set `MONGODB_URI` in `.env`. It must be a **replica set**, because money entries use transactions;
Atlas always is. Collections and indexes are created when the server starts. Then use `npm run dev` as usual;
it skips the local database.

For Atlas, allow your public IP address under Network Access. Some networks use several addresses in turn; if
connections fail on and off with `SSL alert number 80`, add every one of them. If the server reports
`querySrv ECONNREFUSED`, use the longer `mongodb://` address that lists each server instead of `mongodb+srv://`.

## Settings

Every setting is explained in [.env.example](.env.example). None are needed to start.

| Feature | Needs | Without it |
|---|---|---|
| Push notifications with the browser closed | VAPID keys (made by `setup`), HTTPS or localhost, permission in the browser | Reminders appear in the app |
| Text recognition | Nothing | |
| Read with AI | `AI_EXTRACTION_ENABLED=true` and `ANTHROPIC_API_KEY` | Text recognition and rules do all the work |

**About Read with AI:** it is off by default, costs money per use, and sends that one document to the
Anthropic API when you press the button. The default model requires 30-day data retention at Anthropic.

## Tests

```powershell
npm test
```
The browser tests are in LifeOS-UI and use this folder.

## Good to know

- **Offline:** the app opens and says it is offline. Viewing and changing data needs the server; nothing is
  queued or shown as saved when it isn't.
- **Reminders** are sent by the server, so the server must be running. A free Render service sleeps after 15 minutes without
  requests, so `.github/workflows/keep-awake.yml` calls it every 5 minutes. GitHub can start those calls late, so a reminder can
  still be a few minutes late; a paid Render instance or an uptime monitor is exact.
- **Text recognition** reads English. You check every detail before anything is saved.
- **Card numbers, CVVs, PINs and passwords** are refused in finance fields and removed from recognised text.
  The original picture is kept as you uploaded it, so don't upload pictures that show them.
- **A forgotten password can't be reset by text message or email**, because neither service is set up.
- **The vault has its own master password** that nobody can reset. Keep the recovery key it gives you, and read [its limits](docs/VAULT.md#limits-to-know-about).
