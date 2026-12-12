# Operations runbook (ON1X VPS)

This page lists what the server owner must run on the VPS. Nothing here has been run on the server
by the development environment. Run each step in the hosting web console, type passwords yourself,
and never paste secrets into chat, tickets or Git.

## 1. Keep the database container running after a reboot

Find the PostgreSQL container and its restart policy:

```bash
docker ps --format 'table {{.Names}}\t{{.Image}}\t{{.Status}}'
docker inspect -f '{{.Name}} restart={{.HostConfig.RestartPolicy.Name}}' $(docker ps -q)
```

Set the policy to restart automatically (replace `NAME` with the container name from the first command):

```bash
docker update --restart unless-stopped NAME
```

Check that the API and nginx also start after a reboot:

```bash
systemctl is-enabled unibridge nginx docker
```

## 2. Nightly backups

Copy the script to the VPS (it lives in this repository under `tools/backup-postgres.sh`), make it
executable, and run it once by hand. If the container is not found automatically, set its name:

```bash
sudo install -m 750 /opt/unibridge/tools/backup-postgres.sh /usr/local/sbin/backup-postgres.sh
sudo UB_DB_CONTAINER=NAME /usr/local/sbin/backup-postgres.sh
```

Add a cron job for 03:15 server time (edit with `sudo crontab -e`):

```cron
15 3 * * * UB_DB_CONTAINER=NAME /usr/local/sbin/backup-postgres.sh >> /var/log/unibridge-backup.log 2>&1
```

Confirm that a file appears under `/var/backups/unibridge/db/` after the first run. Copy a backup
off the VPS at least once a week; a backup on the same disk does not protect against disk loss.

## 3. Health checks

```bash
curl -fsS https://127.0.0.1/api/health -k
systemctl status unibridge --no-pager
journalctl -u unibridge -n 50 --no-pager
```

`/api/health` must return `{"status":"ok"}`. A 502 from nginx means the API is down or cannot reach
the database; check the container status first.

## 4. Updating the site

Website updates do not create a desktop release. Pull the integration branch, install, build and restart:

```bash
cd /opt/unibridge
git fetch ourrepo
git merge --ff-only FETCH_HEAD
npm ci
npm run build --workspace apps/web
npm run migrate --workspace apps/api
sudo systemctl restart unibridge
```

Run the migration step before the restart. Migrations 022 (task blocks) and 023 (suggestions) are
additive and do not change existing rows.
