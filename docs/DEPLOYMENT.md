# Deployment

The server serves both the API and the built web app, so one Node process, one MongoDB and one private
folder are enough.

## 1. Database (MongoDB Atlas)

1. Create a cluster and a database user with read and write access to one database.
2. Under Network Access, allow only your server's IP address.
3. Copy the connection string into `MONGODB_URI`, including a database name:
   `mongodb+srv://USER:PASSWORD@cluster.example.mongodb.net/life_organizer`

A self-hosted MongoDB works if it runs as a replica set (one member is enough).

## 2. Server

Install Node.js 22.13 or later and copy LifeOS-API and LifeOS-UI into folders beside each other. In LifeOS-UI:

```
npm ci
npm run build
```

Then in LifeOS-API:

```
npm ci
npm run setup
```

Set these in `.env`:

| Variable | Production value |
|---|---|
| `NODE_ENV` | `production` |
| `COOKIE_SECURE` | `true` (the server refuses to start otherwise) |
| `MONGODB_URI` | your connection string |
| `CLIENT_ORIGINS` | your address, such as `https://life.example.com` |
| `CLIENT_DIST` | the built web app; only needed if LifeOS-UI isn't in a folder beside this one |
| `TRUST_PROXY` | `1` behind one reverse proxy |
| `STORAGE_DIR` | an absolute path on a persistent disk, outside any web root |
| `VAPID_SUBJECT` | `mailto:` followed by your own address |

Start it in LifeOS-API with `npm start` under a process manager (systemd, PM2 or your host's own). Create your account
straight away: until the first account exists, anyone who can reach the address could register.

## 3. HTTPS

HTTPS is required for sign-in, the vault, installing the app and push notifications. Example with Caddy:

```
life.example.com {
    reverse_proxy localhost:4000
}
```

With Nginx, set `client_max_body_size` above both `FILES_MAX_MB` and `MAX_UPLOAD_MB` times the number of files sent together, and
pass `Host` and `X-Forwarded-For`. Don't expose port 4000 itself to the internet.

## 4. Optional: separate worker

Text recognition is the heaviest work. To keep it out of the API process, set `RUN_WORKERS=false` for the
API and run `npm run worker` as a second process with `RUN_WORKERS=true`. Both need the same database
**and** the same `STORAGE_DIR`. Exactly one of these must be true: the API runs the workers, or a worker
process does. Otherwise reminders and uploads stop.

Hosts that put idle apps to sleep or wipe their disk are unsuitable: reminders would not fire, and uploads
would be lost.

## 5. Backups

Back up both parts together:

1. The database: Atlas backups, or `mongodump --uri "<MONGODB_URI>" --archive=life.gz --gzip`
2. The `STORAGE_DIR` folder and, with `FILES_STORAGE=s3`, the bucket

Keep `.env` somewhere safe as well. A new `JWT_SECRET` only signs everyone out, but new VAPID keys
mean each device must turn notifications on again. Test a restore with `mongorestore` into another
database before you rely on it.

## 6. Check and update

- `GET /api/health` returns 200 when the database is reachable, and 503 when it isn't.
- To update: back up, copy the new versions, run `npm ci` in both folders and `npm run build` in LifeOS-UI, then restart. Open browsers
  offer a reload when a new version is ready.
