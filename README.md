# Vacationwindow

Self-hosted planner for family vacations: a year view of everyone's dates, German
school and public holidays, automatic vacation suggestions and voting, in groups for different trips. German and
English, desktop and phone. One container, one SQLite file, no outside services
except your mail server, the linked calendars and the school holiday data.

## Install in Portainer

1. **Build the image.** Images > Build a new image. Name: `vacationwindow:latest`.
   Build method: Upload. Choose `vacationwindow.tar.gz` and build. The Docker host
   needs internet access for this step (base image and four npm packages).
2. **Create the stack.** Stacks > Add stack > Web editor. Paste `docker-compose.yml`.
   Under "Environment variables" choose Advanced mode, paste `stack.env.example`
   and change the values. Deploy. Leave "Re-pull image" off, the image is local.
   Keep the backticks in both `Host(...)` labels, without them Traefik answers 404.
   `TRAEFIK_NETWORK` is the Docker network your Traefik is in, the same as in your
   other stacks. If Traefik runs with `network_mode: host`, remove both `networks:`
   blocks from the file instead.
3. **DNS.** Your `DOMAIN` has to point to your Traefik. The labels expect the entrypoints
   `web` and `websecure` and a certificate resolver called `cloudflare`.
4. **Sign in.** The first start emails a link to `ADMIN_EMAIL`. The same link is in
   the container log, in case the email does not arrive.

With a Git repository instead: push this folder, use Stacks > Repository, and replace
the `image:` and `pull_policy:` lines with `build: .`.

## Settings

| Variable | Meaning |
|---|---|
| `DOMAIN` | Public domain without `https://`, for example `calendar.example.org`. Passkeys are tied to this domain: after a domain change everyone needs a new one. |
| `ADMIN_EMAIL` | Receives the first link. Only used while there are no accounts. |
| `TRAEFIK_NETWORK` | Docker network shared with Traefik. The container has no port on the host, it is only reachable through Traefik. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | Mail server. Port 587 uses STARTTLS, port 465 uses TLS. Without SMTP you copy invitation links yourself. |
| `SMTP_REQUIRE_TLS` | `false` allows an unencrypted relay inside your network |
| `ALLOW_PRIVATE_CALENDAR_HOSTS` | Host names of calendars in your own network, comma separated, e.g. `nextcloud.lan`. All other internal addresses are refused, so nobody can use a calendar link to probe your network. |
| `SYNC_MINUTES` | How often linked calendars are read, default 30 |
| `REFRESH_HOLIDAYS` | `false` keeps the built-in school holidays and never asks openholidaysapi.org |
| `TRUST_PROXY` | `false` if the container is reachable without a reverse proxy. Used to slow down password guessing per address. |
| `APP_SECRET` | Optional key for encrypting calendar links. Without it a key is created in the data volume. |
| `TZ` | Default `Europe/Berlin` |

Variables that are not in `docker-compose.yml` have to be added there under `environment`.

## How access works

- To enter several days, drag over them with the mouse in the year or month view. On a phone, press and hold a day, then move your finger.
- The language follows the device until someone uses the DE / EN switch at the top. That choice is saved in the account and applies on every device, and for emails.
- New users see a short tour of the calendar and the settings. It can be repeated under Settings, where a search finds every setting.
- An admin invites by email. The link is personal, works once and expires after 14 days.
- New people can ask for an invitation on the sign-in page. Nothing happens until an admin accepts. This can be turned off.
- After that people sign in with a passkey, a password or a one-time link by email, and stay signed in for 180 days on that device.
- The main page lists your groups, one per trip or circle of people. Each has its own members, votes and settings. Dates belong to people and count in all their groups.
- Anyone can create a group. People with an account are asked before they join. Organisers without admin rights can invite new people by email, but an admin has to approve it.
- Per group you choose whether members see the titles of dates or only "Busy". Trips of other groups only show as "Busy".
- Everyone votes for themselves, and for people without an account in their household, such as children. Admins cannot vote for others.
- People in a household can edit each other's dates. Each household has one admin, who invites people and accepts requests to join, and can hand this role over. Everyone picks a household from a list or adds a new one. All signed-in users see the names of the households in that list, but not who is in them.
- Everyone can add themselves to the dates of others in their household, or take themselves off again, and the same for people without an account. The household's admin, and whoever a date belongs to, can put anyone on it. This also works for single events of connected calendars, within the household. Dates whose title is hidden from you cannot be changed.
- For each date, including events from connected calendars, you choose who sees what it is: your groups, only your household, or only the people on it. Everyone else sees "Busy", and does not see info-only dates at all. Settings > "What I share" lists all your coming dates.
- Admins of the site can edit dates that are shared with groups, but do not see hidden titles and cannot put people with an account into a household.

## Calendars

Any calendar with an ICS link works (Google, iCloud, Outlook, Nextcloud and others), or a one-time `.ics` file. Calendars are only read. All-day and multi-day events count, appointments with a time are left out unless switched on. Yearly one-day events such as birthdays count as info only. Providers may refresh their links with a delay of several hours.

## Backup and update

Stop the container and back up the volume `vacationwindow-data` (database and `secret.key`). To update, build the new archive under the same name `vacationwindow:latest`, then open the stack in Portainer and choose "Update the stack". The data stays in the volume.

## Development

`npm ci && npm test`. Start with `ADMIN_EMAIL=you@example.org npm start`. The demo is built with `tools/build-demo.sh`.

School holidays: [OpenHolidays API](https://www.openholidaysapi.org), ODbL 1.0. Font: Hanken Grotesk, SIL OFL 1.1.
