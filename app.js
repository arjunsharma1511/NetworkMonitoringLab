"use strict";

const STORAGE = "tracepoint-progress-v1";
const TOTAL = cases.reduce((sum, item) => sum + item.tasks.length, 0);
const ALL_TASKS = cases.flatMap((item, caseIndex) => item.tasks.map((_, taskIndex) => `${caseIndex}/${taskIndex}`));
const $ = id => document.getElementById(id);
const preference = matchMedia("(prefers-reduced-motion: reduce)");
let motionPaused = preference.matches;
let completed = load();
let caseIndex = 0;
let taskIndex = 0;
let cursor = -1;
let selected = null;
let timer = null;
let animations = [];
let packetPins = new Set();
let recordPins = new Set();
let activeFilter = {};

const currentCase = () => cases[caseIndex];
const currentTask = () => currentCase().tasks[taskIndex];
const currentKey = () => `${caseIndex}/${taskIndex}`;

function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE));
    return new Set(Array.isArray(saved) ? saved.filter(key => ALL_TASKS.includes(key)) : []);
  } catch {
    return new Set();
  }
}

function save() {
  try {
    localStorage.setItem(STORAGE, JSON.stringify([...completed]));
  } catch {
    $("progress-label").title = "Browser storage is unavailable. Keep this tab open to retain progress.";
  }
}

function updateProgress() {
  const allDone = completed.size === TOTAL;
  $("progress-label").textContent = `${completed.size} / ${TOTAL} complete`;
  $("progress").value = completed.size;
  $("resume").textContent = allDone ? "View certificate" : completed.size ? "Resume the lab" : "Start the lab";
  $("cert-form").hidden = !allDone;
  $("cert-state").textContent = allDone
    ? "All 18 challenges complete. Download your training certificate."
    : "Finish all 18 challenges to unlock a downloadable certificate.";
  $("next").disabled = !completed.has(currentKey());
  $("task-complete").hidden = !completed.has(currentKey());
  $("next").textContent = currentKey() === ALL_TASKS.at(-1) ? "View completion" : "Next challenge";
}

function renderNavigation() {
  $("captures").innerHTML = cases.map((item, index) => {
    const score = item.tasks.filter((_, taskNumber) => completed.has(`${index}/${taskNumber}`)).length;
    return `<button type="button" data-case="${index}" ${index === caseIndex ? 'aria-current="step"' : ""}><strong>${item.name}</strong><span>${item.topic}</span><small>${score} / ${item.tasks.length} complete</small></button>`;
  }).join("");
  $("tasks").innerHTML = currentCase().tasks.map((item, index) => {
    const done = completed.has(`${caseIndex}/${index}`);
    return `<button type="button" data-task="${index}" ${index === taskIndex ? 'aria-current="step"' : ""} aria-label="Challenge ${index + 1}: ${item.title}${done ? ", complete" : ""}">Challenge ${index + 1}${done ? " ✓" : ""}</button>`;
  }).join("");
}

function openCase(nextCase, nextTask, focus = true) {
  stopReplay();
  caseIndex = nextCase;
  taskIndex = nextTask;
  packetPins = new Set();
  recordPins = new Set();
  activeFilter = {};
  $("filters").reset();
  const item = currentCase();
  const task = currentTask();
  renderNavigation();
  $("case-summary").innerHTML = `<div><h3>${item.name}</h3><span>Fictional capture · 16 Nov 2026 · UTC</span></div><p>${item.brief}</p>`;
  $("mission").innerHTML = `<header><h3 id="mission-title" tabindex="-1">${task.title}</h3><span id="task-complete" class="done" hidden>Complete</span></header>
    <p>${task.scope}</p><details><summary>Show a hint</summary><p>${task.hint}</p></details><a href="#review">Go to your finding</a>`;
  $("choices").innerHTML = `<fieldset><legend>Which finding is best supported?</legend>${task.options.map((option, index) =>
    `<label><input type="radio" name="finding" value="${index}"><span>${option}</span></label>`).join("")}</fieldset>`;
  renderRecords();
  renderTimeline();
  rewind();
  updateBoard();
  feedback("", "");
  updateProgress();
  if (focus) $("mission-title").focus();
}

function showMotion() {
  document.documentElement.classList.toggle("motion-paused", motionPaused);
  $("motion").textContent = motionPaused ? "Enable motion" : "Pause motion";
  $("motion").setAttribute("aria-pressed", String(motionPaused));
  if (motionPaused) cancelMotion();
}

function cancelMotion() {
  animations.forEach(animation => animation.cancel());
  animations = [];
  $("moving").hidden = true;
  $("mirrored").hidden = true;
}

function center(element) {
  const root = $("packet-map").getBoundingClientRect();
  const node = element.getBoundingClientRect();
  return `translate(${node.left - root.left + node.width / 2}px, ${node.top - root.top + node.height / 2}px) translate(-50%, -50%)`;
}

function animateMarker(id, nodes, duration, delay = 0) {
  const marker = $(id);
  if (!marker.animate) return;
  marker.hidden = false;
  const animation = marker.animate(nodes.map(node => ({ transform: center($(node)), opacity: 1 })), {
    duration, delay, easing: "linear"
  });
  animations.push(animation);
  animation.onfinish = () => { marker.hidden = true; };
}

function renderFlow(packet, animate) {
  cancelMotion();
  $("packet-source").textContent = hosts[packet.source][1];
  $("packet-target").textContent = hosts[packet.destination][1];
  $("packet-map").dataset.protocol = packet.protocol;
  $("replay-position").textContent = `Packet #${packet.id} · ${packet.time} UTC`;
  $("flow-caption").textContent = `${hosts[packet.source][0]} to ${hosts[packet.destination][0]} via ${packet.protocol} · ${packet.summary}`;
  if (animate && !motionPaused) {
    animateMarker("moving", ["packet-source", "tap", "packet-target"], 640);
    animateMarker("mirrored", ["tap", "analyzer"], 295, 330);
  }
}

function selectPacket(packet, animate = true, keepPlaying = false) {
  if (!keepPlaying) stopReplay();
  selected = packet;
  cursor = packet.id - 1;
  renderFlow(packet, animate);
  updateHighlights();
  renderDetails();
}

function rewind() {
  stopReplay();
  cancelMotion();
  cursor = -1;
  selected = null;
  $("packet-source").textContent = "Source";
  $("packet-target").textContent = "Destination";
  $("packet-map").dataset.protocol = "";
  $("replay-position").textContent = "Ready";
  $("flow-caption").textContent = "Play the trace or step through individual packets.";
  renderRows();
  renderDetails();
}

function stopReplay() {
  clearTimeout(timer);
  timer = null;
  $("play").textContent = "Play trace";
}

function nextPacket() {
  const packets = currentCase().packets;
  if (cursor + 1 >= packets.length) return false;
  selectPacket(packets[cursor + 1], true, true);
  return true;
}

function tick() {
  if (!nextPacket() || cursor === currentCase().packets.length - 1) {
    stopReplay();
    return;
  }
  timer = setTimeout(tick, 885);
}

function renderTimeline() {
  $("timeline").innerHTML = currentCase().packets.map(packet =>
    `<button type="button" data-packet="${packet.id}" data-protocol="${packet.protocol}" aria-label="Packet ${packet.id}, ${packet.protocol}, ${packet.time} UTC" title="${packet.time} · ${packet.protocol}"><span></span><small>${packet.id}</small></button>`).join("");
}

function packetMatches(packet) {
  const { host, protocol, port } = activeFilter;
  return (!host || [hosts[packet.source][0], hosts[packet.destination][0]].includes(host)) &&
    (!protocol || packet.protocol === protocol) && (!port || packet.port === Number(port));
}

function renderRows() {
  const matches = currentCase().packets.filter(packetMatches);
  $("rows").innerHTML = matches.map(packet => `<tr data-row="${packet.id}">
    <td><button type="button" data-packet="${packet.id}" aria-label="Inspect packet ${packet.id}">#${packet.id}</button></td>
    <td>${packet.time}</td><td>${hosts[packet.source][0]}</td><td>${hosts[packet.destination][0]}</td>
    <td><span class="protocol" data-protocol="${packet.protocol}">${packet.protocol}</span></td><td>${packet.port}</td><td>${packet.summary}</td></tr>`).join("")
    || '<tr><td colspan="7">No matching packets. Check the address or clear a filter.</td></tr>';
  $("match-count").textContent = `${matches.length} of ${currentCase().packets.length} packets shown. Replay uses the full trace.`;
  updateHighlights();
}

function updateHighlights() {
  document.querySelectorAll("[data-packet]").forEach(button => {
    const id = Number(button.dataset.packet);
    const active = selected?.id === id;
    button.setAttribute("aria-pressed", String(active));
    button.classList.toggle("pinned", packetPins.has(id));
    if (button.closest("tr")) button.closest("tr").classList.toggle("selected", active);
  });
}

function renderDetails() {
  const packet = selected;
  if (!packet) {
    $("details").innerHTML = '<h3 id="details-title">Packet details</h3><p>Select a packet in the list or timeline to inspect it.</p>';
    return;
  }
  const previous = currentCase().packets[packet.id - 2];
  const elapsed = previous ? `${((packet.offset - previous.offset) / 1000).toFixed(3)} s after previous packet` : "First observed packet";
  $("details").innerHTML = `<h3 id="details-title">Packet #${packet.id}</h3>
    <p class="packet-summary">${packet.summary}</p><dl>
    <div><dt>Capture time</dt><dd>${packet.time} UTC</dd></div>
    <div><dt>Timing</dt><dd>${elapsed}</dd></div>
    <div><dt>Source</dt><dd>${hosts[packet.source][0]}:${packet.sourcePort} · ${hosts[packet.source][1]}</dd></div>
    <div><dt>Destination</dt><dd>${hosts[packet.destination][0]}:${packet.port} · ${hosts[packet.destination][1]}</dd></div>
    <div><dt>Protocol</dt><dd>${packet.protocol}${packet.protocol === "DNS" ? " over UDP" : ["TLS", "SSH"].includes(packet.protocol) ? " over TCP" : ""}</dd></div>
    <div><dt>Frame length</dt><dd>${packet.length} bytes</dd></div></dl>
    <button class="quiet pin" id="pin-packet" type="button" aria-pressed="${packetPins.has(packet.id)}">${packetPins.has(packet.id) ? "Unpin" : "Pin"} packet #${packet.id}</button>`;
}

function renderRecords() {
  $("records").innerHTML = currentCase().records.map(item => `<article>
    <p class="eyebrow">${item.kind} · ${item.id}</p><h4>${item.title}</h4><p class="meta">${item.source}</p><p>${item.text}</p>
    <button class="quiet pin" type="button" data-record="${item.id}" aria-label="Pin record ${item.id}" aria-pressed="false">Pin record</button></article>`).join("");
}

function updateBoard() {
  const packets = [...packetPins].sort((a, b) => a - b).map(id => `#${id}`).join(", ") || "none";
  const records = [...recordPins].sort().join(", ") || "none";
  $("board").textContent = `Pinned packets: ${packets} · Pinned records: ${records}`;
}

function feedback(message, tone) {
  $("feedback").textContent = message;
  $("feedback").dataset.tone = tone;
}

function matchesPins(actual, expected) {
  return expected.length === actual.size && expected.every(id => actual.has(id));
}

function grade() {
  const task = currentTask();
  const finding = document.querySelector('input[name="finding"]:checked');
  if (packetPins.size !== task.packets.length || recordPins.size !== task.records.length) {
    return feedback(`This challenge needs ${task.packets.length} packet(s) and ${task.records.length} supporting record(s). Review the scope and adjust your pins.`, "review");
  }
  if (!matchesPins(packetPins, task.packets) || !matchesPins(recordPins, task.records)) {
    return feedback(`Check which evidence matches the scope. ${task.hint}`, "review");
  }
  if (!finding) return feedback("Your pinned evidence matches. Choose a finding before checking again.", "review");
  if (Number(finding.value) !== task.answer) {
    return feedback("Your pinned evidence matches. Choose the finding that stays within what those records actually show.", "review");
  }
  completed.add(currentKey());
  save();
  updateProgress();
  renderNavigation();
  feedback(task.explanation, "pass");
}

$("motion").addEventListener("click", () => { motionPaused = !motionPaused; showMotion(); });
preference.addEventListener("change", event => { motionPaused = event.matches; showMotion(); });
$("play").addEventListener("click", () => {
  if (timer !== null) return stopReplay();
  if (cursor >= currentCase().packets.length - 1) cursor = -1;
  $("play").textContent = "Pause replay";
  tick();
});
$("step").addEventListener("click", () => {
  stopReplay();
  if (!nextPacket()) $("replay-position").textContent = "End of trace · rewind to replay";
});
$("rewind").addEventListener("click", rewind);
$("filters").addEventListener("submit", event => {
  event.preventDefault();
  activeFilter = { host: $("host").value.trim(), protocol: $("protocol").value, port: $("port").value };
  renderRows();
});
$("clear").addEventListener("click", () => {
  $("filters").reset();
  activeFilter = {};
  renderRows();
});

function inspectionClick(event) {
  const button = event.target.closest("[data-packet]");
  if (button) selectPacket(currentCase().packets[Number(button.dataset.packet) - 1]);
}

$("timeline").addEventListener("click", inspectionClick);
$("rows").addEventListener("click", inspectionClick);
$("details").addEventListener("click", event => {
  if (event.target.id !== "pin-packet") return;
  stopReplay();
  const { id } = selected;
  if (packetPins.has(id)) packetPins.delete(id);
  else packetPins.add(id);
  const pressed = packetPins.has(id);
  event.target.setAttribute("aria-pressed", String(pressed));
  event.target.textContent = `${pressed ? "Unpin" : "Pin"} packet #${id}`;
  updateBoard();
  updateHighlights();
});
$("records").addEventListener("click", event => {
  const button = event.target.closest("[data-record]");
  if (!button) return;
  const id = button.dataset.record;
  if (recordPins.has(id)) recordPins.delete(id);
  else recordPins.add(id);
  button.setAttribute("aria-pressed", String(recordPins.has(id)));
  button.setAttribute("aria-label", `${recordPins.has(id) ? "Unpin" : "Pin"} record ${id}`);
  button.textContent = recordPins.has(id) ? "Unpin record" : "Pin record";
  updateBoard();
});
$("captures").addEventListener("click", event => {
  const button = event.target.closest("[data-case]");
  if (!button) return;
  const index = Number(button.dataset.case);
  const next = cases[index].tasks.findIndex((_, position) => !completed.has(`${index}/${position}`));
  openCase(index, Math.max(0, next));
});
$("tasks").addEventListener("click", event => {
  const button = event.target.closest("[data-task]");
  if (button) openCase(caseIndex, Number(button.dataset.task));
});
$("check").addEventListener("click", grade);

function openKey(key, focus = true) {
  const [caseNumber, taskNumber] = key.split("/").map(Number);
  openCase(caseNumber, taskNumber, focus);
}

function showCertificate() {
  $("certificate").scrollIntoView();
  if (!$("cert-form").hidden) $("learner").focus({ preventScroll: true });
}

$("next").addEventListener("click", () => {
  const next = ALL_TASKS[ALL_TASKS.indexOf(currentKey()) + 1];
  if (next) openKey(next);
  else showCertificate();
});
$("resume").addEventListener("click", () => {
  const first = ALL_TASKS.find(key => !completed.has(key));
  if (first) openKey(first);
  else showCertificate();
});
$("reset").addEventListener("click", () => {
  if (!confirm("Clear this lab’s completed challenges from this browser?")) return;
  completed.clear();
  save();
  openCase(0, 0);
});
$("cert-form").addEventListener("submit", event => {
  event.preventDefault();
  const name = $("learner").value.trim();
  if (!name || completed.size !== TOTAL) return;
  const canvas = document.createElement("canvas");
  canvas.width = 1500;
  canvas.height = 940;
  const context = canvas.getContext("2d");
  context.fillStyle = "#0c1832";
  context.fillRect(0, 0, 1500, 940);
  context.strokeStyle = "#61e6e3";
  context.lineWidth = 4;
  context.strokeRect(45, 45, 1410, 850);
  context.textAlign = "center";
  function line(text, y, font, colour) {
    context.fillStyle = colour;
    context.font = font;
    context.fillText(text, 750, y, 1240);
  }
  line("TRACEPOINT NETWORK TRAINING", 163, "bold 28px system-ui", "#61e6e3");
  line("Certificate of Completion", 289, "bold 70px system-ui", "#ffffff");
  line("Awarded to", 372, "30px system-ui", "#a9bed6");
  line(name, 485, "bold 84px system-ui", "#ffffff");
  line("Network Monitoring and Threat Indicators", 624, "bold 44px system-ui", "#61e6e3");
  line("Packet analysis · Evidence correlation · Investigation hand-off", 685, "28px system-ui", "#d8e8f7");
  line(`${TOTAL} challenges completed · ${new Date().toLocaleDateString(undefined, { dateStyle: "long" })}`, 802, "28px system-ui", "#a9bed6");
  const link = document.createElement("a");
  link.download = "Tracepoint-Certificate.png";
  link.href = canvas.toDataURL("image/png");
  link.click();
});

showMotion();
openCase(0, 0, false);
