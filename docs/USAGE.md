# UltraAgent Dashboard

Local browser monitor for UltraAgent workspaces. Displays live worker status, messages, tool output, and file-edit claims stored under the workspace `.ultraagent` directory. It binds to `127.0.0.1` only. No workspace data is included in this repository.

Requires Node.js 22.5 or newer. Run `npm install`, then `node server.mjs C:\path\to\workspace`. Open the localhost address printed by the server. Set `ULTRAAGENT_DASHBOARD_PORT=0` to choose a free port.

The monitor works without the agent runtime. To enable the New agent and Send message controls, set `ULTRAAGENT_ENTRY` to the path of a compatible `ultraagent.mjs`. Without it, these controls return a 503 response. Run `npm test` for the local server smoke test.
