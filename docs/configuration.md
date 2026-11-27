# Declarative YAML configuration

Set `CONFIG_FILE` to a YAML file to load settings and resources at startup. Start with [toolbox.example.yaml](../toolbox.example.yaml), or use **Configuration → Export all as YAML** in Toolbox. Each server, profile, rule, Smart Collection, notification channel/template, watcher and RSS feed also has an **Export YAML** action.

```sh
CONFIG_FILE=./toolbox.yaml APP_MASTER_KEY=... ABS_ADMIN_TOKEN=... pnpm dev
```

The file requires `version: 1`. All other sections are optional. Related resources are grouped under `conversion`, `notifications` and `rssProxy`. Configuration is applied before jobs, sockets and scans start. Invalid YAML, missing environment variables, invalid rules and missing resource references prevent startup. Database changes and encrypted secrets are imported in one transaction; a failed import rolls them back.

## Docker Compose

Run this from the repository root, with your existing ABS server reachable from the Toolbox container:

```yaml
services:
  toolbox:
    build: .
    restart: unless-stopped
    ports:
      - '127.0.0.1:3000:3000'
    volumes:
      - toolbox-data:/data
      - ./toolbox.yaml:/config/toolbox.yaml:ro
    environment:
      DATA_DIR: /data
      CONFIG_FILE: /config/toolbox.yaml
      APP_MASTER_KEY: ${APP_MASTER_KEY:?Set APP_MASTER_KEY}
      ABS_ADMIN_TOKEN: ${ABS_ADMIN_TOKEN:?Set ABS_ADMIN_TOKEN}

volumes:
  toolbox-data:
```

Create a persistent master key with `openssl rand -base64 32`, keep it in `.env`, and retain it across restarts. Mount your YAML read only and run `docker compose up -d --build`. After editing the file, run `docker compose restart toolbox`.

Use the ABS URL reachable **inside the container** in `servers[].url`. For example, use `http://audiobookshelf:80` when ABS uses its default container port and both services share a Docker network. A port published on the host can differ from the container port. `localhost` inside Toolbox refers to Toolbox itself.

## IDs, updates and ownership

Every resource has an explicit `id` containing letters, numbers, underscores or hyphens. References such as `serverId`, `policyId`, `profileId`, `inputProfileId`, `ruleId`, `channelId` and `templateId` use these IDs. ABS library IDs and user IDs remain the IDs from ABS.

On restart, an existing ID updates that entry. New IDs create entries. Exporting a UI entry and adding its YAML back to the active file adopts the existing entry and locks it. Runtime data such as conversion history, collection targets, membership, watcher recovery history and RSS subscription tokens are retained.

Removing an entry or section from YAML **retains its stored configuration and unlocks it**. It does not delete or disable it. To stop a resource declaratively, set `enabled: false` before removing it

## Environment variables and secrets

Any scalar value can be supplied with an explicit reference:

```yaml
servers:
  - id: main
    name: ABS
    url: http://audiobookshelf:80
    adminApiToken:
      env: ABS_ADMIN_TOKEN
notifications:
  channels:
    - id: discord
      name: Discord
      provider: discord
      webhookUrl:
        env: DISCORD_WEBHOOK_URL
```

Literal secret strings also work. Values stored as credentials are encrypted with `APP_MASTER_KEY`, as with UI configuration. Environment references are resolved at startup; changing a variable requires restarting Toolbox. Missing or empty referenced variables fail startup. Values must have the type required by the field; environment references yield strings, so they are most useful for credentials and URLs.

Exports replace ABS API tokens, Discord webhook URLs, ntfy tokens, private RSS source URLs and header values, and metrics scrape tokens with `{ env: VARIABLE_NAME }` placeholders. They never export stored secret values or RSS subscription tokens. Set the generated variable names to the corresponding values before reloading an export. Exported variable names are placeholders and may differ from the names in your original file.

## Supported sections

| Section                    | Content                                                                       |
| -------------------------- | ----------------------------------------------------------------------------- |
| `settings`                 | Application settings, using their environment variable names                  |
| `servers`                  | ABS connection name, URL, admin token and optional user capture settings      |
| `conversion.inputProfiles` | Input audio matching conditions                                               |
| `conversion.profiles`      | Output codec, bitrate, channels, metadata and optional RSS encoding options   |
| `conversion.policies`      | Server/library scope, concurrency, start delay, enabled and dry run flags     |
| `conversion.rules`         | Ordered input condition/profile to output profile rules                       |
| `conversion.scan`          | Global conversion scan schedule                                               |
| `smartLists`               | Smart Collection or playlist targets, rule trees, ordering and scan schedules |
| `notifications.channels`   | Discord or ntfy destinations and credentials                                  |
| `notifications.templates`  | Event-specific Liquid title/body templates                                    |
| `notifications.rules`      | Event, server, condition tree and enabled flag                                |
| `notifications.actions`    | Ordered channel/template actions for notification rules                       |
| `libraryWatches`           | Library recovery/transfer settings and scan schedules                         |
| `rssProxy`                 | Global RSS proxy enabled flag                                                 |
| `rssProxy.feeds`           | Private source URL/header, output profile and cache retention                 |
| `absMetrics`               | Metrics enabled flag, scan schedule and optional scrape token                 |

The fields match the corresponding UI/API inputs, with an added `id`. **Export YAML** provides the full syntax for any existing entry, including complex rule trees. Exports of an individual entry include its dependencies. Exporting a conversion policy includes its rules; exporting a single conversion rule includes that rule and its referenced policy/profiles/server. Notification rule exports include their actions, channels, templates and server.

### Application settings

`settings` accepts `DATA_DIR`, `HOST`, `PORT`, `AUTH_MODE`, `PUBLIC_URL`, `OIDC_ISSUER_URL`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `OIDC_SCOPES`, `OIDC_ALLOWED_SUBJECTS`, `APP_MASTER_KEY`, `METRICS_ENABLED` and `LOG_LEVEL`. Unknown setting names are rejected. Environment variables override YAML settings; unspecified settings use the usual defaults. `CONFIG_FILE` itself is set through the environment.

```yaml
version: 1
settings:
  PUBLIC_URL: https://toolbox.example.internal
  AUTH_MODE: oidc
  OIDC_ISSUER_URL: https://identity.example.internal
  OIDC_CLIENT_ID: toolbox
  OIDC_CLIENT_SECRET: { env: TOOLBOX_OIDC_SECRET }
  METRICS_ENABLED: true
```

Application settings are configured at startup and have no UI editor. Resource exports do not include the `settings` section; keep these deployment settings in your own YAML or environment.

### Smart Collections and library watchers

```yaml
version: 1
smartLists:
  - id: fantasy
    name: Fantasy
    serverId: main
    libraryId: YOUR_ABS_LIBRARY_ID
    target: { kind: collection }
    enabled: true
    scanMode: on-reconnect
    scanIntervalMinutes: 60
    rule:
      type: predicate
      predicate: { field: genre, operator: is, value: Fantasy }
    order: { field: title, direction: asc }

libraryWatches:
  - id: library-recovery
    serverId: main
    libraryId: YOUR_ABS_LIBRARY_ID
    enabled: true
    transferUserData: false
    scanMode: on-reconnect
    scanIntervalMinutes: 60
```

Define `main` in `servers`, or reference an existing stored server ID. A watcher created from YAML initially displays its library ID as its name. Its ABS library must exist when the watcher runs.

### Notifications

```yaml
version: 1
notifications:
  channels:
    - id: ntfy
      name: Book notifications
      provider: ntfy
      baseUrl: https://ntfy.sh
      topic: my-books
      token:
        env: NTFY_TOKEN
      enabled: true
  templates:
    - id: finished-message
      name: Finished book
      eventType: abs.user.media.finished
      title: '{{ user.username }} finished a book'
      body: '{{ media.title }}'
  rules:
    - id: finished
      name: Notify when finished
      serverId: main
      eventType: abs.user.media.finished
      enabled: true
      condition:
        type: group
        operator: and
        children: []
  actions:
    - id: send-finished
      ruleId: finished
      position: 0
      channelId: ntfy
      templateId: finished-message
```

Private user events require user capture. Configure `servers[].capture` with `mode: all` or `mode: selected` and `selectedUserIds`. Toolbox creates its usual managed per-user API credentials after connecting to ABS.

### RSS and metrics

```yaml
version: 1
absMetrics:
  enabled: true
  scrapeToken:
    env: ABS_METRICS_SCRAPE_TOKEN
  scanMode: on-reconnect
  scanIntervalMinutes: 60
rssProxy:
  enabled: true
  feeds:
    - id: private-podcast
      name: Podcast
      sourceUrl:
        env: PODCAST_SOURCE_URL
      headerName: Authorization
      headerValue:
        env: PODCAST_AUTHORIZATION
      profileId: aac-64
      cacheDays: 7
```

RSS headers are optional; provide both header fields or neither. RSS requests retain the public destination checks used by UI-created feeds. New feeds generate private subscription tokens; updating their YAML preserves existing subscription URLs. Metrics scrape tokens must contain 16–256 characters.

## Notification deduplication

All notification types, including custom WebSocket events, share a deduplication guard. Identical rendered messages for the same event type, server, subject and channel are suppressed for 30 seconds. This also prevents overlapping rules or actions from sending identical messages to the same channel. Different users, books, session IDs, destinations or message contents remain separate. Repeated identical alerts inside this window are intentionally collapsed; after the window they can notify again.

Playback-started and session-closed notifications additionally retain a per-action session identity in SQLite, so repeated updates, reconnects or Toolbox restarts do not resend the same session notification. The deduplication claim and delivery job are saved together in one database transaction. Existing queued jobs remain compatible. Webhook retries can still duplicate a message if the remote service accepted it but the network failed before acknowledging the response; this does not provide exactly-once delivery.

The main ABS token's owner always uses the existing primary connection for their own progress and session-close events. Both `all` and `selected` capture modes exclude that user from additional API-key/socket creation, even if their ID is listed explicitly. The UI marks this user as using the primary connection. Other selected users receive their own managed capture connections.
