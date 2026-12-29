# UltraAgent Dashboard

[![Dashboard tests](https://github.com/shah77pc/ultraagent-dashboard/actions/workflows/tests.yml/badge.svg)](https://github.com/shah77pc/ultraagent-dashboard/actions/workflows/tests.yml)

I built UltraAgent Dashboard to monitor a local UltraAgent workspace in a browser. I bring worker availability, recent activity, room messages, tool output, and file-edit claims together in one live view.

![UltraAgent Dashboard running against an empty local workspace](docs/dashboard-empty-workspace.png)

*Dashboard rendered locally against an empty temporary workspace. Live workers fill these views when connected.*

## How it works

- `server.mjs` serves the UI over HTTP and broadcasts workspace updates over WebSocket. It binds to `127.0.0.1`.
- `app.js`, `index.html`, and `style.css` implement the responsive browser interface.
- The server reads agent activity, room messages, and edit claims from the selected workspace's `.ultraagent` directory. It writes only a local socket registration file for the active dashboard process.
- Agent deploy and message controls call a compatible UltraAgent runtime when `ULTRAAGENT_ENTRY` points to its `ultraagent.mjs` file.

```mermaid
flowchart LR
    Workspace[".ultraagent workspace state"] --> Server["server.mjs"]
    Server --> Snapshot["HTTP snapshot"]
    Server --> Stream["WebSocket updates"]
    Snapshot --> Browser["Browser dashboard"]
    Stream --> Browser
    Browser --> Commands["Agent command endpoint"]
    Commands --> Runtime["Compatible UltraAgent runtime"]
```

### Source map

| File | Function |
| --- | --- |
| `server.mjs` | Local HTTP and WebSocket server, workspace snapshot, and agent command bridge |
| `app.js` | Worker list, room, stream, activity, and file-edit views |
| `index.html` | Accessible page structure and controls |
| `style.css` | Responsive dark interface |
| `server.test.mjs` | Local server smoke tests |

### Data sources and endpoints

The server reads each agent's recent `activity.ndjson` events and configuration, the shared `room.ndjson` conversation, and active edit claims from `edits.sqlite`. It checks recorded process IDs to distinguish online workers. The browser loads `GET /api/state` for a snapshot and receives updates over `/stream` WebSocket. The `POST /api/command` endpoint forwards deploy and send actions to a configured UltraAgent runtime. The HTTP server binds to loopback and checks the browser origin for command requests.

## Setup

Requires Node.js 22.5 or newer.

```powershell
npm install
node server.mjs C:\path\to\workspace
```

Open the localhost address printed by the server. The default port is `4173`; set `ULTRAAGENT_DASHBOARD_PORT=0` to choose a free port. The chosen workspace path appears in the dashboard header.

To enable agent commands, set `ULTRAAGENT_ENTRY` to the absolute path of a compatible UltraAgent runtime before starting the dashboard:

```powershell
$env:ULTRAAGENT_ENTRY = 'C:\path\to\ultraagent.mjs'
node server.mjs C:\path\to\workspace
```

Worker monitoring works from the workspace files. `ULTRAAGENT_ENTRY` enables the New agent and Send message controls by connecting them to a compatible runtime.

## Tests

```powershell
npm test
```

The two included smoke tests passed locally. They start the server against a temporary workspace, check page delivery and the state endpoint, and exercise the command endpoint's response to its runtime configuration.

## Workspace integration

The dashboard reads the `.ultraagent` data layout produced by the companion UltraAgent runtime. Workspace state and account configuration stay on the local machine; the repository contains the dashboard source and tests.
