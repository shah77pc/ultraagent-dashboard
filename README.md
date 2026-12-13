# UltraAgent Dashboard

A local browser monitor for an UltraAgent workspace. It shows worker availability, recent activity, room messages, tool output, and file-edit claims in one live view.

## How it works

- `server.mjs` serves the UI over HTTP and broadcasts workspace updates over WebSocket. It binds to `127.0.0.1`.
- `app.js`, `index.html`, and `style.css` implement the responsive browser interface.
- The server reads agent activity, room messages, and edit claims from the selected workspace's `.ultraagent` directory. It writes only a local socket registration file for the active dashboard process.
- Agent deploy and message controls call a compatible UltraAgent runtime when `ULTRAAGENT_ENTRY` points to its `ultraagent.mjs` file.

## Setup

Requires Node.js 22.5 or newer.

```powershell
npm install
node server.mjs C:\path\to\workspace
```

Open the localhost address printed by the server. The default port is `4173`; set `ULTRAAGENT_DASHBOARD_PORT=0` to choose a free port.

To enable agent commands, set `ULTRAAGENT_ENTRY` to the absolute path of a compatible UltraAgent runtime before starting the dashboard:

```powershell
$env:ULTRAAGENT_ENTRY = 'C:\path\to\ultraagent.mjs'
node server.mjs C:\path\to\workspace
```

The monitor remains usable without that runtime. Its agent command endpoint returns a clear `503` response when the runtime path is unavailable.

## Tests

```powershell
npm test
```

The included smoke tests start the server against a temporary empty workspace, check the page and state endpoint, and check the missing-runtime response. They do not exercise a live agent or browser session.

## Scope

This repository contains the dashboard source and a local server test. It includes no workspace state, messages, credentials, or private logs. The interface expects the `.ultraagent` data layout used by the companion UltraAgent runtime; other versions may require changes.
