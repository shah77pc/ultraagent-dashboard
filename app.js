const byId = (id) => document.getElementById(id);
const state = { agents: [], edits: [], selected: "", filter: "online", query: "", tab: "room", live: new Map(), room: new Map(), drafts: new Map(), completedStreams: new Set() };
const cards = new Map();
const timeFormat = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" });

function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
}

function setStatus(element, status) {
  element.textContent = status;
  element.dataset.state = status;
}

function updateMetrics() {
  byId("online-count").textContent = state.agents.filter((agent) => agent.online).length;
  byId("working-count").textContent = state.agents.filter((agent) => agent.status === "Working").length;
  byId("claim-count").textContent = state.edits.length;
}

function activeAgent() {
  return state.agents.find((agent) => agent.id === state.selected);
}

function focusAgent(id, tab) {
  state.selected = id;
  renderFloor();
  selectTab(tab);
  if (matchMedia("(max-width: 675px)").matches) byId("inspector-title").scrollIntoView({ block: "nearest" });
}

function lastWork(agent, currentOnly = false) {
  const events = agent.events || [];
  const latestTurn = currentOnly ? events.findLastIndex((event) => event.type === "working") : -1;
  return events.slice(Math.max(latestTurn, 0)).findLast((event) =>
    ["working", "tool", "file", "result", "error"].includes(event.type));
}

function workLabel(agent, event) {
  if (agent.claim) return `Editing ${agent.claim.path}, lines ${agent.claim.first}?${agent.claim.last}`;
  if (!event) return agent.status === "Working" ? "Working on a request" : "No recorded work";
  const text = event.text.split("\n", 1)[0];
  return text.length > 160 ? text.slice(0, 159) + "?" : text;
}

function workDetails(agent) {
  const events = agent.events || [];
  const started = events.findLast((event) => event.type === "working");
  const turnStart = started ? events.lastIndexOf(started) : 0;
  const steps = events.slice(turnStart);
  const latest = steps.findLast((event) => ["tool", "file", "result", "error"].includes(event.type));
  const claims = state.edits.filter((claim) => claim.agent === agent.id);
  const live = state.live.get(agent.id);
  const phase = agent.status === "Working" && (live?.answer ? "Streaming answer" : live?.reasoningStarted ? "Reasoning" : "");
  return { started, latest, claims, phase };
}

function claimLabel(claim) {
  return `${claim.path}:${claim.first}?${claim.last}`;
}

function formatTime(event) {
  return Number.isFinite(event?.time) ? timeFormat.format(event.time) : "";
}

let previousWork = "";
function renderWork() {
  const active = state.agents.filter((agent) => agent.online && (agent.status === "Working" || agent.claim));
  const candidates = active.length ? active : state.agents.filter((agent) => lastWork(agent));
  const entries = candidates.map((agent) => ({ agent, event: lastWork(agent, active.length > 0), detail: workDetails(agent) }))
    .sort((a, b) => Number(Boolean(b.agent.claim)) - Number(Boolean(a.agent.claim)) || (b.event?.time ?? 0) - (a.event?.time ?? 0));
  const visible = active.length ? entries : entries.slice(0, 8);
  const count = byId("work-count");
  count.textContent = active.length ? `${active.length} active` : visible.length ? "Recent work" : "";
  const signature = JSON.stringify(visible.map(({ agent, event, detail }) => [agent.id, agent.status, agent.model, event, detail]));
  if (signature === previousWork) return;
  previousWork = signature;
  const list = byId("work-list");
  const scroll = list.scrollTop;
  const rows = visible.map(({ agent, event, detail }) => {
    const row = node("button", undefined, "work-row");
    row.type = "button";
    row.addEventListener("click", () => focusAgent(agent.id, agent.claim || event?.type === "file" ? "files" : "activity"));
    const identity = node("span", undefined, "work-identity");
    identity.append(node("strong", agent.id, "work-agent"));
    if (agent.model) identity.append(node("small", agent.model));
    const information = node("span", undefined, "work-information");
    const action = detail.latest?.text.split("\n", 1)[0] || workLabel(agent, event);
    const actionText = node("strong", action, "work-action");
    actionText.title = action;
    information.append(actionText);
    const task = detail.started?.text;
    if (task && task !== action) {
      const label = node("span", task, "work-task");
      label.title = task;
      information.append(label);
    }
    if (detail.claims.length) {
      const ranges = detail.claims.map(claimLabel).join(" ? ");
      const label = node("span", ranges, "work-ranges");
      label.title = ranges;
      information.append(label);
    }
    const meta = node("span", undefined, "work-meta");
    const status = node("span", undefined, "status");
    setStatus(status, agent.status);
    if (detail.phase) status.textContent = detail.phase;
    meta.append(status);
    const time = formatTime(detail.started || event);
    if (time) meta.append(node("time", time));
    row.append(identity, information, meta);
    return row;
  });
  list.replaceChildren(...(rows.length ? rows : [node("p", "No file or tool activity recorded yet.", "work-empty")]));
  list.scrollTop = scroll;
}

function makeCard(agent) {
  const card = byId("station-template").content.firstElementChild.cloneNode(true);
  card.querySelector(".agent-name").textContent = agent.id;
  card.addEventListener("click", () => focusAgent(agent.id, "stream"));
  cards.set(agent.id, card);
  return card;
}

function updateCard(agent, card, liveOnly = false) {
  const live = state.live.get(agent.id);
  const tool = agent.events?.findLast((event) => event.type === "tool" || event.type === "working");
  const screen = !agent.online ? "Offline" : agent.status !== "Working" ? "Ready"
    : live?.answer || live?.reasoning || tool?.text || "Working";
  card.querySelector(".screen-text").textContent = screen.slice(-65);
  if (liveOnly) return;
  card.dataset.state = agent.status;
  card.setAttribute("aria-pressed", String(agent.id === state.selected));
  setStatus(card.querySelector(".status"), agent.status);
  const event = lastWork(agent, agent.status === "Working");
  const action = card.querySelector(".station-action");
  action.textContent = agent.status === "Working" || agent.claim ? workLabel(agent, event)
    : event ? `Last: ${workLabel(agent, event)}` : agent.online ? "Ready for a task" : "Disconnected";
  action.title = action.textContent;
  const file = agent.claim
    ? `${agent.claim.path} · ${agent.claim.first}–${agent.claim.last}`
    : agent.events?.findLast((event) => event.type === "file")?.text.split("\n", 1)[0] || "No file activity";
  const label = card.querySelector(".file-label");
  label.textContent = file;
  label.title = file;
}

function renderFloor() {
  updateMetrics();
  renderWork();
  const query = state.query.trim().toLowerCase();
  const visible = state.agents.filter((agent) =>
    (state.filter === "all" || (state.filter === "online" && agent.online) ||
      (state.filter === "working" && agent.status === "Working")) && agent.id.toLowerCase().includes(query));
  if (!state.selected && visible.length) state.selected = visible[0].id;
  const container = byId("stations");
  const current = [...container.children];
  const next = visible.map((agent) => {
    const card = cards.get(agent.id) || makeCard(agent);
    updateCard(agent, card);
    return card;
  });
  if (current.length !== next.length || current.some((card, i) => card !== next[i])) {
    container.replaceChildren(...next);
  }
  byId("empty").hidden = visible.length > 0;
  const noOnline = !query && state.filter === "online";
  byId("empty-heading").textContent = noOnline ? "No workers online" : "No matching workers";
  byId("empty-detail").textContent = noOnline ? "Deployed workers will appear here when they connect."
    : "Try a different name or filter.";
  byId("show-all").hidden = state.filter === "all" && !query;
}

function setStreamText(id, text, placeholder) {
  const target = byId(id);
  const next = text || placeholder;
  if (target.textContent !== next) {
    const wasAtBottom = target.scrollHeight - target.scrollTop - target.clientHeight < 28;
    target.textContent = next;
    if (wasAtBottom) target.scrollTop = target.scrollHeight;
  }
  target.dataset.live = String(Boolean(text));
}

function renderStreams(agent = activeAgent()) {
  const live = state.live.get(agent?.id);
  const lastAnswer = !live && agent?.events?.findLast((event) => event.type === "said")?.text;
  setStreamText("answer", live?.answer || lastAnswer, agent ? "Waiting for the next response." : "Select a workstation to watch its output.");
  setStreamText("reasoning", live?.reasoning, live?.reasoningStarted && agent?.status === "Working"
    ? "Reasoning started. Waiting for a summary."
    : "Summaries appear when the model provides them.");
}

function renderFiles(agent) {
  const agentClaims = state.edits.filter((claim) => claim.agent === agent?.id);
  const history = (agent?.events || []).filter((event) => event.type === "file"
    || (event.type === "result" && /^(Edited |Replaced |Written )/.test(event.text))).slice(-6).reverse();
  const claimList = agentClaims.map((claim) => {
    const item = node("div", undefined, "claim-entry");
    item.append(node("strong", claim.path), node("span", `Lines ${claim.first}–${claim.last}`));
    return item;
  });
  byId("claims").replaceChildren(...(claimList.length ? claimList : [node("p", "No active claims.", "muted")]));
  const files = byId("files");
  const open = new Set([...files.querySelectorAll("details[open]")].map((item) => item.dataset.key));
  const fileEntries = history.map((event) => {
    const [heading, ...lines] = event.text.split("\n");
    if (!lines.length) return node("div", heading, "file-entry");
    const entry = node("details", undefined, "file-entry");
    entry.dataset.key = `${event.time ?? ""}:${heading}`;
    entry.open = open.has(entry.dataset.key);
    entry.append(node("summary", heading), node("pre", lines.join("\n")));
    return entry;
  });
  files.replaceChildren(...(fileEntries.length ? fileEntries : [node("p", "No file activity yet.", "muted")]));
}

function renderActivity(agent) {
  const history = (agent?.events || []).filter((event) => event.type !== "idle").slice(-14).reverse();
  const entries = history.map((event) => {
    const entry = node("li");
    if (Number.isFinite(event.time)) entry.append(node("time", timeFormat.format(event.time)));
    const compact = event.type === "file" ? event.text.split("\n", 1)[0] : event.text;
    entry.append(document.createTextNode(compact));
    return entry;
  });
  byId("activity").replaceChildren(...(entries.length ? entries : [node("li", "No activity yet.")]));
}

function handleName(id) {
  return id === "_operator" ? "Human" : id;
}

function routeKey(message) {
  return `${message.streamId}:${message.to}`;
}

function rememberRoomMessage(message) {
  if (!message.id) return;
  state.room.set(message.id, message);
  if (message.streamId) {
    const key = routeKey(message);
    state.drafts.delete(key);
    state.completedStreams.add(key);
    if (state.completedStreams.size > 120) state.completedStreams.delete(state.completedStreams.values().next().value);
  }
  if (state.room.size > 80) state.room.delete(state.room.keys().next().value);
}

let roomRenderPending = false;
function refreshRoom() {
  if (roomRenderPending || state.tab !== "room") return;
  roomRenderPending = true;
  requestAnimationFrame(() => {
    roomRenderPending = false;
    if (state.tab === "room") renderRoom();
  });
}

function renderRoom() {
  const list = byId("room-messages");
  const atBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 40;
  const previousTop = list.scrollTop;
  const messages = [...state.room.values(), ...state.drafts.values()]
    .sort((a, b) => a.time - b.time).slice(-60);
  const rows = messages.map((message) => {
    const row = node("article", undefined, "room-message");
    const heading = node("div", undefined, "room-route");
    const names = node("div", undefined, "room-names");
    const from = node("strong", handleName(message.from));
    const to = node("span", ` to ${handleName(message.to)}`);
    names.append(from, to);
    heading.append(names);
    if (message.draft) heading.append(node("span", "Speaking", "speaking"));
    else if (Number.isFinite(message.time)) heading.append(node("time", timeFormat.format(message.time)));
    row.append(heading, node("p", message.text, "message-body"));
    return row;
  });
  list.replaceChildren(...(rows.length ? rows : [node("p", "New messages between agents and the human will appear here.", "room-empty")]));
  list.scrollTop = atBottom ? list.scrollHeight : previousTop;
  byId("latest-message").disabled = !rows.length;
}

function receiveRoomDelta(message) {
  const key = routeKey(message);
  if (state.completedStreams.has(key)) return;
  let draft = state.drafts.get(key);
  if (!draft) {
    draft = { ...message, text: "", draft: true };
    state.drafts.set(key, draft);
  }
  draft.text += message.text;
  if (message.end && (!draft.text.trim() || draft.text.trim() === "[done]")) state.drafts.delete(key);
  if (state.drafts.size > 24) state.drafts.delete(state.drafts.keys().next().value);
  refreshRoom();
}

function renderInspector() {
  const agent = activeAgent();
  byId("inspector-title").textContent = state.tab === "room" ? "Room conversation" : agent?.id || "Select an agent";
  const status = byId("selected-status");
  status.hidden = !agent || state.tab === "room";
  if (agent) setStatus(status, agent.status);
  const summary = byId("agent-summary");
  summary.hidden = !agent || state.tab === "room";
  if (agent && !summary.hidden) {
    const detail = workDetails(agent);
    const fields = [
      ["Model", agent.model],
      ["Task", detail.started?.text],
      ["Latest action", detail.latest?.text.split("\n", 1)[0]],
      ["Started", formatTime(detail.started)],
      ["Editing", detail.claims.map(claimLabel).join(" ? ")],
    ].filter(([, value]) => Boolean(value));
    summary.replaceChildren(...fields.map(([label, value]) => {
      const entry = node("div");
      entry.append(node("dt", label), node("dd", value));
      return entry;
    }));
    summary.hidden = !fields.length;
  }
  byId("send-form").hidden = !agent;
  renderStreams(agent);
  if (state.tab === "room") refreshRoom();
  if (state.tab === "files") renderFiles(agent);
  if (state.tab === "activity") renderActivity(agent);
}

function selectTab(next) {
  const wasRoom = state.tab === "room";
  state.tab = next;
  if (next === "room" && !wasRoom) byId("room-messages").replaceChildren();
  for (const tab of document.querySelectorAll("[role=tab]")) {
    const selected = tab.dataset.tab === next;
    tab.setAttribute("aria-selected", String(selected));
    tab.tabIndex = selected ? 0 : -1;
    byId(tab.getAttribute("aria-controls")).hidden = !selected;
  }
  renderInspector();
}

function selectFilter(next) {
  state.filter = next;
  for (const button of document.querySelectorAll("[data-filter]")) {
    button.setAttribute("aria-pressed", String(button.dataset.filter === next));
  }
  renderFloor();
  renderInspector();
}

function receive(message) {
  if (message.type === "snapshot") {
    state.agents = message.agents;
    state.edits = message.edits;
    state.room.clear();
    const online = new Set(state.agents.filter((agent) => agent.online).map((agent) => agent.id));
    for (const id of state.live.keys()) {
      if (!online.has(id)) state.live.delete(id);
    }
    if (!online.size) state.drafts.clear();
    for (const entry of message.room || []) rememberRoomMessage(entry);
    byId("workspace").textContent = message.workspace;
    renderFloor();
    renderInspector();
    return;
  }
  if (message.type === "room_message") {
    rememberRoomMessage(message);
    refreshRoom();
    return;
  }
  if (message.type === "room_delta") {
    receiveRoomDelta(message);
    return;
  }
  const agent = state.agents.find((entry) => entry.id === message.from);
  if (!agent) return;
  let live = state.live.get(agent.id);
  if (!live || message.type === "working") {
    live = { answer: "", reasoning: "", reasoningStarted: false, textItem: "", reasonItem: "" };
    state.live.set(agent.id, live);
  }
  if (message.type === "reasoning_started") {
    live.reasoningStarted = true;
    renderWork();
  } else if (message.type === "text_delta" || message.type === "reasoning_delta") {
    const answer = message.type === "text_delta";
    const firstAnswer = answer && !live.answer;
    const field = answer ? "answer" : "reasoning";
    const item = answer ? "textItem" : "reasonItem";
    if (live[item] && message.item !== live[item]) live[field] += "\n\n";
    live[item] = message.item;
    live[field] = (live[field] + message.text).slice(-48_000);
    if (firstAnswer) renderWork();
  } else {
    agent.events = [...(agent.events || []), message].slice(-20);
    if (message.type === "working") agent.status = "Working";
    if (message.type === "idle" || message.type === "error") agent.status = "Available";
    renderFloor();
    if (state.selected === agent.id) renderInspector();
    return;
  }
  const card = cards.get(agent.id);
  if (card) updateCard(agent, card, true);
  if (state.selected === agent.id) renderStreams(agent);
}

function connect() {
  const status = byId("connection");
  const label = status.querySelector("span");
  const socket = new WebSocket(`ws://${location.host}/stream`);
  socket.addEventListener("open", () => { status.classList.add("live"); label.textContent = "Live"; });
  socket.addEventListener("message", (event) => receive(JSON.parse(event.data)));
  socket.addEventListener("close", () => {
    state.agents = [];
    state.edits = [];
    state.live.clear();
    state.room.clear();
    state.drafts.clear();
    state.completedStreams.clear();
    renderFloor();
    renderInspector();
    status.classList.remove("live");
    label.textContent = "Reconnecting";
    setTimeout(connect, 1200);
  });
}

async function command(action, id, text) {
  const response = await fetch("/api/command", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, id, text }),
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || "Request failed.");
  return body.result;
}

for (const control of document.querySelectorAll("[data-filter]")) {
  control.addEventListener("click", () => selectFilter(control.dataset.filter));
}
for (const tab of document.querySelectorAll("[role=tab]")) {
  tab.addEventListener("click", () => selectTab(tab.dataset.tab));
  tab.addEventListener("keydown", (event) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const tabs = [...document.querySelectorAll("[role=tab]")];
    const current = tabs.indexOf(tab);
    const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1
      : (current + tabs.length + (event.key === "ArrowRight" ? 1 : -1)) % tabs.length;
    selectTab(tabs[next].dataset.tab);
    tabs[next].focus();
  });
}
byId("search").addEventListener("input", (event) => {
  state.query = event.target.value;
  renderFloor();
  renderInspector();
});
byId("show-all").addEventListener("click", () => {
  state.query = "";
  byId("search").value = "";
  selectFilter("all");
});
byId("latest-message").addEventListener("click", () => {
  const list = byId("room-messages");
  list.scrollTop = list.scrollHeight;
});
byId("new-agent").addEventListener("click", () => byId("deploy-dialog").showModal());
byId("cancel-deploy").addEventListener("click", () => byId("deploy-dialog").close());
byId("deploy-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const data = new FormData(event.currentTarget);
  const notice = byId("deploy-notice");
  const submit = event.submitter;
  notice.textContent = "Deploying…";
  if (submit) submit.disabled = true;
  try {
    const result = await command("deploy", data.get("id"), data.get("text"));
    state.selected = /^Deployed ([^.]+)\./.exec(result)?.[1].toLowerCase() || String(data.get("id")).toLowerCase();
    byId("deploy-dialog").close();
    byId("deploy-form").reset();
    notice.textContent = "";
    byId("notice").textContent = result;
    renderFloor();
    renderInspector();
  } catch (error) {
    notice.textContent = error.message;
  } finally {
    if (submit) submit.disabled = false;
  }
});
byId("send-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const text = byId("message");
  const notice = byId("notice");
  const submit = event.submitter;
  if (submit) submit.disabled = true;
  try {
    notice.textContent = await command("send", state.selected, text.value);
    text.value = "";
  } catch (error) {
    notice.textContent = error.message;
  } finally {
    if (submit) submit.disabled = false;
  }
});
connect();
