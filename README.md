# Timeclock

A personal time tracking bot for Slack, built on Cloudflare Workers with D1.

## Commands

| Command | Description |
|---|---|
| `/clockin <message> [#tag1 #tag2]` | Clock in with a message and optional tags |
| `/clockout` | Clock out of the current entry |
| `/timesheet [today\|week\|YYYY-MM-DD] [#tag]` | View time entries with optional date range and tag filter |
| `/config-clock [key] [value]` | View or update settings (`timezone`, `channel`, `reminder_hours`) |

### Behavior

- `/clockin` while already clocked in will automatically close the previous entry and start a new one.
- `/timesheet` defaults to today. Each entry has an overflow menu with Edit and Delete options. Editing opens a modal with start/end time, message, timezone, and tags.
- Tags are optional, parsed from `#hashtags` in the message text, and can be used to filter timesheets.

### Automated features

- **Inactivity reminders** (every 15 min): If you've been clocked in for more than `reminder_hours` (default 3), the bot sends a message with "Clock out now", "Clock out at...", and "Still working" buttons. "Still working" snoozes reminders for 3 hours. Otherwise, reminders repeat hourly.
- **Daily summary** (midnight UTC): Posts a summary of the previous 24 hours to the configured channel.
- **Weekly summary** (Monday midnight UTC): In addition to the daily summary, posts a weekly rollup with per-day and per-tag breakdowns.

## Setup

### Prerequisites

- [Cloudflare account](https://dash.cloudflare.com/)
- [Wrangler CLI](https://developers.cloudflare.com/workers/wrangler/install-and-update/)
- A Slack workspace where you can create apps

### 1. Create the D1 database

```sh
wrangler d1 create timeclock-db
```

Update `database_id` in `wrangler.toml` with the ID from the output.

### 2. Apply the schema

```sh
wrangler d1 execute timeclock-db --file=src/db/schema.sql --remote
```

### 3. Create a Slack app

At [api.slack.com/apps](https://api.slack.com/apps):

1. **Slash Commands** -- add `/clockin`, `/clockout`, `/timesheet`, `/config-clock`, all pointing to `https://<your-worker>/slack/commands`
2. **Interactivity & Shortcuts** -- enable interactivity, set URL to `https://<your-worker>/slack/interactions`
3. **OAuth & Permissions** -- add bot scopes: `chat:write`, `commands`
4. **Install to workspace** and copy the bot token (`xoxb-...`)

### 4. Set secrets

```sh
wrangler secret put SLACK_SIGNING_SECRET  # from Basic Information > Signing Secret
wrangler secret put SLACK_BOT_TOKEN       # from OAuth & Permissions > Bot User OAuth Token
```

### 5. Deploy

```sh
wrangler deploy
```

### 6. Configure

In Slack:

```
/config-clock channel #your-channel
```

## Development

```sh
npm install
npm test         # run tests (vitest + cloudflare workers pool)
npm run dev      # local dev server
```

Test secrets are in `.dev.vars` (test-only placeholder values).

## License

MIT
