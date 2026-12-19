# OpenChat Agent Library and Static Publishing Architecture

## Current architecture observed

- `server.py` runs a shared `ThreadingHTTPServer` through `UnifiedHandler`; `/lernen` and `/code` are dispatched to their existing handlers, while chat and unclaimed paths use `ChatHandler`.
- `chat.db` owns users, cookie sessions, chats, messages, `agent_runs`, `agent_events`, and agent tool logs. An agent run is created for each agent-mode request and is already associated with an owned chat and user.
- `openchat_agent.runtime` executes bounded, registered tools. It does not launch a website server.
- `openchat_services.artifact_service` stores owner- and chat-associated artifacts and immutable artifact versions. Files are constrained to relative paths and bounded sizes under `artifacts/<artifact-id>/<version>/`.
- A `website` artifact is already a supported artifact type. Its metadata can identify an entry file, and the service can read a particular file from a particular version.
- The signed-in chat UI is `public/index.html` plus `public/js/chat-app.js`; shared navigation is mounted by `public/js/openchat-ui.js`. The sidebar already hosts secondary product actions.
- Website content cannot safely be served as ordinary HTML from the OpenChat origin: generated JavaScript would share the application origin and its cookies. Deployment rendering therefore must keep generated HTML inside a sandboxed browser context, not return it as a top-level document.

## Proposed ownership and identifiers

| Identifier | Scope and purpose |
| --- | --- |
| `chat_id` | Existing conversation identifier; remains unchanged. |
| `agent_runs.id` | Existing identifier for one execution/request; remains unchanged. |
| `agent_sessions.id` | New internal database key for one durable agent project per owned chat. |
| `agent_sessions.agent_uuid` | New random UUID v4, unique and stable for the agent project; the primary site's public route key. |
| `artifacts.id` | Existing artifact identifier; multiple artifacts may belong to one chat. |
| `agent_deployments.id` | New internal deployment-row identifier. |
| `agent_deployments.deployment_uuid` | New route UUID. The first website deployment for a project reuses `agent_uuid`; additional website deployments get their own UUID. |

No normal chat is assigned an agent UUID. Existing chats with agent runs are backfilled once, without changing their chat or run identifiers.

## Data model and migration

Add idempotent tables to the existing `chat.db`:

- `agent_sessions`: internal ID, unique `agent_uuid`, unique chat association, owner, timestamps, optional archive marker.
- `agent_deployments`: internal ID, unique route UUID, agent-session/artifact/owner association, validated entrypoint, `private|public` visibility, `stopped|running` state, current deployment version, timestamps.
- `agent_deployment_versions`: immutable deployment-version to artifact-version and entrypoint mapping.
- `agent_deployment_assets`: immutable per-deployment-version allowlist containing relative path, MIME type, size, and checksum.

Create indexes for owner/update ordering, UUID lookup, chat ownership, and version/asset lookup. Migration uses `CREATE TABLE/INDEX IF NOT EXISTS`, then fills missing agent sessions only for existing `agent_runs` joined to chats owned by the same user. It never resets or rewrites user data.

## Request and UI flow

1. On the first agent-mode run for an owned chat, create-or-load its `agent_sessions` row and keep that UUID for later runs.
2. The protected Agent Library API returns only the signed-in user's projects, real artifacts, actual file counts, latest run state, and deployments. Search, filters, sorting, and bounded pagination operate on persisted data.
3. The sidebar opens the Library within the existing `/` application. It hides the composer while active; opening a project chat uses the existing chat API and restores its saved messages and latest agent plan/events. A Library return action preserves the current chat.
4. Start/publish accepts only a `website` artifact belonging to the same owner and agent chat. It validates an HTML entrypoint and constructs a versioned allowlist from supported static files. It does not execute build tools, Python, shell, or package installers.
5. Stop disables route resolution without deleting the chat, artifact, or deployment versions. Publishing stores a new immutable manifest; a failed publish leaves the last active version intact. Rollback creates a new deployment version using a prior manifest.
6. Privacy changes are owner-checked, same-origin POSTs. Private is the default; unauthenticated and non-owner requests to a private route and its assets return indistinguishable 404 responses. Making a deployment public requires explicit confirmation. Public means reachable wherever the existing host is reachable, not globally internet-hosted.

## Safe website delivery

- Add only exact UUID and UUID-prefixed asset routes; existing `/lernen`, `/code`, `/manage`, API, and static routes retain precedence. Unknown UUIDs and malformed paths return 404.
- Never serve generated HTML as a top-level same-origin document. A trusted OpenChat wrapper fetches the published HTML as JSON and places it into an `<iframe sandbox="allow-scripts">` without `allow-same-origin`, forms, popups, downloads, or top navigation. A restrictive CSP permits only inline and allowlisted deployment assets and denies network/API connections.
- Relative assets resolve through an owner/public-checked deployment asset route. HTML subpage navigation is mediated by a small message bridge that accepts messages only from that iframe and requests only normalized, allowlisted HTML paths.
- Only supported static extensions are publishable. Hidden files, credentials/config files, server-side code, executables, symlinks, unlisted files, directory listing, traversal, and files outside the selected artifact version are never exposed.
- Responses use `X-Content-Type-Options: nosniff` and `Cache-Control: no-store` so privacy changes and stop take effect without relying on cache invalidation.

## Implementation and verification sequence

1. Add the modular SQLite service and idempotent migration/backfill.
2. Bind UUID creation to agent-mode run creation and return project metadata through owner-checked APIs.
3. Implement deployment validation, version manifests, privacy controls, and UUID/static routing.
4. Integrate the in-app Library and project actions into the existing chat shell and design tokens.
5. Validate with temporary databases and isolated test identities; exercise UUID persistence, artifact ownership, publish/stop/rollback, private/public access, safe asset routing, traversal, and the no-server-code allowlist. Smoke-check the real `server.py` startup and existing routes without modifying or deleting production records.

## Boundaries and known limitations

- This is static website hosting, not a general application runtime. Backend-dependent sites must be identified as unsupported instead of being reported as successfully deployed.
- Public access is limited to the network/domain already reaching OpenChat. No router, firewall, tunnel, or port configuration is changed.
- External network/API access from generated site code is blocked by the preview policy; local published assets are supported.
- Existing agent chats without a website remain visible as agent projects, but cannot be started as websites until they contain a validated website artifact.
