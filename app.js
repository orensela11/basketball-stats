import {
  ACTION_ROWS,
  finalTableText,
  gameFileStem,
  mergeGames,
  newStats,
  normalizeNumber,
  parseRoster,
  playingFor,
  points,
  scoreLine,
  sortedNumbers,
  tableColumns,
  tableRow,
  teamTotals,
} from "./stats.js";
import {
  finishRotation,
  formatClock,
  hasStarted,
  lineupSize,
  liveTotals,
  newRotation,
  parseWhole,
  quarterPlaysOut,
  randomLineup,
  startQuarter,
  substitute,
  substitutionProblem,
} from "./rotation.js";
import {
  FT_SPOT,
  clientToCourt,
  drawCourt,
  drawFreeThrowLabel,
  drawShot,
  isFreeThrowSpot,
  isThreePointer,
  snapToCourt,
  spreadShots,
} from "./court.js";
import { parseReport, reportFiles } from "./export.js";

const CURRENT_KEY = "bbstats.current";
const GAMES_KEY = "bbstats.games";
const SHOT_MAP_KEY = "bbstats.shotMap";
const MY_TEAM_KEY = "bbstats.myTeam"; // my team's name from the last game or roster
let columns = []; // live table columns; MIN and +/- appear once minutes are tracked

const $ = (id) => document.getElementById(id);

let game = loadCurrent();
let pending = null; // [label, counter] while choosing a player
let removeMode = false;
let shownGame = null; // finished game on the final screen
let pendingShot = null; // {x, y, kind: "fg2" | "fg3" | "ft", made} while the shot dialog is open
const courtMarks = drawCourt($("court")); // SVG layer for the flash circles on the live court

const FLASH_MS = 500;
const SHOT_LABELS = { fg2: "FG", fg3: "3P", ft: "FT" };
const SHOT_TITLES = { fg2: "2-point field goal", fg3: "3-point field goal", ft: "Free throw" };

function loadJson(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}

function loadCurrent() {
  const current = loadJson(CURRENT_KEY, null) ?? { players: {}, names: {} };
  current.shots ??= [];
  return current;
}

function saveCurrent() {
  localStorage.setItem(CURRENT_KEY, JSON.stringify(game));
}

function loadGames() {
  return loadJson(GAMES_KEY, []);
}

function saveGames(games) {
  localStorage.setItem(GAMES_KEY, JSON.stringify(games));
}

function playerLabel(number) {
  const name = game.names[number];
  return name ? `#${number} ${name}` : `#${number}`;
}

function setStatus(text) {
  $("status").textContent = text;
}

function hasPlayers() {
  if (Object.keys(game.players).length) return true;
  alert("Add a player first.");
  return false;
}

// ---- Table ----

function buildTableHeader() {
  const tr = document.createElement("tr");
  for (const col of columns) {
    const th = document.createElement("th");
    th.textContent = col;
    if (col === "Name") th.className = "name";
    tr.append(th);
  }
  $("stats-table").tHead.replaceChildren(tr);
}

function appendRow(tbody, values, className) {
  const tr = document.createElement("tr");
  if (className) tr.className = className;
  values.forEach((v, i) => {
    const td = document.createElement("td");
    td.textContent = v;
    if (columns[i] === "Name") td.className = "name";
    tr.append(td);
  });
  tbody.append(tr);
}

function teamScore() {
  return points(teamTotals(game.players));
}

function refreshTable() {
  const rot = game.rotation;
  const playing = rot ? liveTotals(rot, teamScore()) : null;
  const wanted = tableColumns(true, true, !!playing);
  if (wanted.join() !== columns.join()) {
    columns = wanted;
    buildTableHeader();
  }
  const time = (label) => (playing ? playingFor(playing, label) : null);
  const tbody = $("stats-table").tBodies[0];
  tbody.replaceChildren();
  for (const number of sortedNumbers(game.players)) {
    const onCourt = rot?.onCourt.includes(number);
    appendRow(tbody, tableRow(number, game.players[number], game.names, true, time(number)), onCourt ? "on-court" : "");
  }
  appendRow(tbody, tableRow("TEAM", teamTotals(game.players), game.names, true, time("TEAM")), "team");
  refreshClock();
}

function teams() {
  return game.teams ?? { my: "", opp: "", home: true };
}

function refreshGameName() {
  const t = teams();
  $("game-name").textContent =
    t.my || t.opp ? `${t.my || "My team"} vs ${t.opp || "?"} · ${t.home === false ? "Away" : "Home"}` : "Set teams…";
}

function refreshStartersReminder() {
  const missing = Object.keys(game.players).length > 0 && !game.rotation?.onCourt.length;
  $("starters-warning").hidden = !missing;
  $("starters").classList.toggle("remind", missing);
}

function refreshClock() {
  refreshGameName();
  refreshStartersReminder();
  const rot = game.rotation;
  $("game-clock").hidden = !rot;
  if (!rot) return;
  $("game-clock").textContent =
    rot.quarter === null
      ? "Starting 5 set - press Quarter to start"
      : `Q${rot.quarter} ${formatClock(rot.clock)} · ${teamScore()}-${rot.opp}`;
}

// ---- Recording ----

function buildActionButtons() {
  const container = $("action-rows");
  ACTION_ROWS.forEach((row, r) => {
    row.forEach(([label, counter], c) => {
      const button = document.createElement("button");
      button.textContent = label;
      button.style.gridRow = r + 1;
      button.style.gridColumn = c + 1;
      if (counter.endsWith("_made")) button.classList.add("made");
      if (counter.endsWith("_missed")) button.classList.add("missed");
      button.addEventListener("click", () => chooseAction(label, counter));
      container.append(button);
    });
  });
}

function chooseAction(label, counter) {
  if (!hasPlayers()) return;
  pending = [label, counter];
  showPicker();
}

// Once the app knows who is on the court, new stats go to those players only.
// Remove still lists everyone, so a benched player's stat can be corrected.
function playersToCredit() {
  const onCourt = game.rotation?.onCourt ?? [];
  return !removeMode && onCourt.length ? [...onCourt].sort() : sortedNumbers(game.players);
}

function showPicker() {
  const [label] = pending;
  $("picker-prompt").textContent = removeMode ? `Remove ${label} from whom?` : `Who gets: ${label}?`;
  const buttons = $("picker-buttons");
  buttons.replaceChildren();
  for (const number of playersToCredit()) {
    const button = document.createElement("button");
    button.textContent = playerLabel(number);
    button.addEventListener("click", () => record(number));
    buttons.append(button);
  }
  $("picker").hidden = false;
  $("picker").classList.toggle("remove-mode", removeMode);
}

function setRemoveMode(on) {
  removeMode = on;
  $("actions-title").textContent = on ? "REMOVE a stat - choose category" : "Record a stat";
  $("actions").classList.toggle("remove-mode", on);
  $("remove").textContent = on ? "Cancel remove" : "Remove";
  $("remove").classList.toggle("armed", on);
}

function finishAction() {
  pending = null;
  setRemoveMode(false);
  $("picker").hidden = true;
}

function cancelAction() {
  if (removeMode) setStatus("Cancelled - nothing removed");
  else if (pending) setStatus("Cancelled - nothing recorded");
  finishAction();
}

function toggleRemove() {
  if (removeMode) {
    cancelAction();
    return;
  }
  if (!hasPlayers()) return;
  pending = null;
  $("picker").hidden = true;
  setRemoveMode(true);
  setStatus("Remove: choose the category to subtract");
}

function record(number) {
  const [label, counter] = pending;
  const stats = game.players[number];
  if (!removeMode) {
    stats[counter] += 1;
    setStatus(`Last: ${label} -> ${playerLabel(number)}`);
  } else if (stats[counter] > 0) {
    stats[counter] -= 1;
    removeLastMappedShot(number, counter);
    setStatus(`Removed: ${label} from ${playerLabel(number)}`);
  } else {
    setStatus(`Nothing removed - ${playerLabel(number)} has no ${label} recorded`);
  }
  saveCurrent();
  finishAction();
  refreshTable();
}

function removeLastMappedShot(number, counter) {
  const [kind, result] = counter.split("_");
  const made = result === "made";
  for (let i = game.shots.length - 1; i >= 0; i--) {
    const s = game.shots[i];
    if (s.n === number && s.kind === kind && s.made === made) {
      game.shots.splice(i, 1);
      return;
    }
  }
}

// ---- Shot map (live) ----

function setShotMapOpen(open) {
  $("court-panel").hidden = !open;
  $("game-body").classList.toggle("split", open);
  $("open-shot-map").textContent = open ? "Close shot map" : "Open shot map";
  localStorage.setItem(SHOT_MAP_KEY, open ? "open" : "closed");
}

function toggleCourtPanel() {
  setShotMapOpen($("court-panel").hidden);
}

function onCourtTap(event) {
  const tapped = clientToCourt($("court"), event.clientX, event.clientY);
  const point = snapToCourt(tapped.x, tapped.y);
  if (!point) return;
  const { x, y } = point;
  if (!Object.keys(game.players).length) {
    alert("Add a player first.");
    return;
  }
  let kind;
  if (isFreeThrowSpot(x, y)) kind = "ft";
  else kind = isThreePointer(x, y) ? "fg3" : "fg2";
  const spot = kind === "ft" ? FT_SPOT : { x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100 };
  pendingShot = { ...spot, kind, made: null };
  showShotResultStep();
  $("shot-dialog").showModal();
}

function showShotResultStep() {
  $("shot-title").textContent = SHOT_TITLES[pendingShot.kind];
  $("shot-result").hidden = false;
  $("shot-player-prompt").hidden = true;
  $("shot-players").hidden = true;
  $("shot-back").hidden = true;
}

function chooseShotResult(made) {
  pendingShot.made = made;
  const label = `${SHOT_LABELS[pendingShot.kind]} ${made ? "made" : "missed"}`;
  $("shot-title").textContent = `${SHOT_TITLES[pendingShot.kind]} - ${made ? "made" : "missed"}`;
  $("shot-player-prompt").textContent = `Who gets: ${label}?`;
  const buttons = $("shot-players");
  buttons.replaceChildren();
  for (const number of playersToCredit()) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = playerLabel(number);
    button.addEventListener("click", () => recordShot(number));
    buttons.append(button);
  }
  $("shot-result").hidden = true;
  $("shot-player-prompt").hidden = false;
  $("shot-players").hidden = false;
  $("shot-back").hidden = false;
}

function recordShot(number) {
  const { x, y, kind, made } = pendingShot;
  const counter = `${kind}_${made ? "made" : "missed"}`;
  game.players[number][counter] += 1;
  if (kind !== "ft") game.shots.push({ n: number, x, y, kind, made });
  saveCurrent();
  refreshTable();
  const text = `Last: ${SHOT_LABELS[kind]} ${made ? "made" : "missed"} -> ${playerLabel(number)}`;
  setStatus(text);
  $("shot-dialog").close();
  flashShot(x, y, made);
}

function flashShot(x, y, made) {
  const circle = drawShot(courtMarks, x, y, made, "flash");
  circle.setAttribute("r", 0.4);
  setTimeout(() => circle.remove(), FLASH_MS);
}

// ---- Players ----

function openAddPlayer() {
  $("add-number").value = "";
  $("add-name").value = "";
  $("add-dialog").returnValue = "";
  $("add-dialog").showModal();
  $("add-number").focus();
}

function onAddPlayerClosed() {
  if ($("add-dialog").returnValue !== "ok") return;
  const raw = $("add-number").value;
  const name = $("add-name").value.trim();
  const number = normalizeNumber(raw);
  if (number === null) {
    alert(`'${raw.trim()}' is not a number from 00 to 99.`);
    return;
  }
  if (number in game.players) {
    alert(`Player #${number} is already in the table.`);
    return;
  }
  game.players[number] = newStats();
  if (name) game.names[number] = name;
  saveCurrent();
  setStatus(`Added player ${playerLabel(number)}`);
  refreshTable();
  if (pending) showPicker();
}

async function onRosterChosen() {
  const file = $("roster-file").files[0];
  $("roster-file").value = "";
  if (!file) return;
  let text;
  try {
    const bytes = await file.arrayBuffer();
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    alert("The file is not UTF-8 text. Save it as 'CSV UTF-8' and try again.");
    return;
  }
  const { players, problems, team } = parseRoster(text);
  if (team) {
    game.teams = { ...teams(), my: team };
    localStorage.setItem(MY_TEAM_KEY, team);
  }
  let added = 0;
  let updated = 0;
  for (const [number, name] of players) {
    if (number in game.players) {
      updated += 1;
    } else {
      game.players[number] = newStats();
      added += 1;
    }
    if (name) game.names[number] = name;
  }
  saveCurrent();
  refreshTable();
  if (pending) showPicker();

  let summary = `Loaded ${added} new player(s)`;
  if (updated) summary += `, ${updated} already in the table (stats kept, names updated)`;
  if (team) summary += ` - team: ${team}`;
  setStatus(summary);
  if (problems.length) alert(`${summary}.\n\nSkipped lines:\n${problems.join("\n")}`);
  else if (!players.length) alert("No players found in the file.");
}

// ---- Minutes and plus/minus ----

const numbersText = (numbers) => numbers.map((n) => `#${n}`).join(" ");

function readScore(id, errorId) {
  const score = parseWhole($(id).value, 999);
  if (score === null) $(errorId).textContent = "Enter the opponent score (a whole number).";
  return score;
}

function openQuarter() {
  if (!hasPlayers()) return;
  cancelAction();
  const rot = game.rotation;
  const running = rot && rot.quarter !== null;
  $("quarter-opp-label").textContent = running ? `Opponent score at the end of Q${rot.quarter}` : "Opponent score now";
  $("quarter-opp").value = String(rot?.opp ?? 0);
  $("quarter-error").textContent = "";
  const buttons = $("quarter-buttons");
  buttons.replaceChildren();
  for (const q of [1, 2, 3, 4]) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = `Q${q}`;
    if (running && q === rot.quarter) button.className = "primary";
    button.addEventListener("click", () => chooseQuarter(q));
    buttons.append(button);
  }
  $("quarter-dialog").showModal();
}

function chooseQuarter(q) {
  const opp = readScore("quarter-opp", "quarter-error");
  if (opp === null) return;
  let rot = game.rotation;
  if (rot && rot.quarter !== null && q <= rot.quarter) {
    let question = `Restart Q${q} with the clock at 10:00?`;
    if (q < rot.quarter) {
      question = quarterPlaysOut(rot, q)
        ? `Go back to Q${q}? The time left in Q${rot.quarter} is counted as played.`
        : `Start at Q${q} instead of Q${rot.quarter}?`;
    }
    if (!confirm(question)) return;
  }
  let note = "";
  if (!rot || !rot.onCourt.length) {
    const lineup = randomLineup(sortedNumbers(game.players));
    rot = game.rotation = newRotation(lineup, teamScore());
    note = ` - no starting 5 chosen, picked at random: ${numbersText(lineup)}`;
  }
  startQuarter(rot, q, teamScore(), opp);
  saveCurrent();
  refreshTable();
  $("quarter-dialog").close();
  setStatus(`Q${q} started - clock at 10:00${note}`);
}

let starterPicks = [];

function openStarters() {
  if (!hasPlayers()) return;
  if (game.rotation && hasStarted(game.rotation)) {
    alert("The game clock has started - use SUB to change the players on the court.");
    return;
  }
  cancelAction();
  starterPicks = game.rotation ? [...game.rotation.onCourt] : [];
  renderStarters();
  $("starters-dialog").showModal();
}

function renderStarters() {
  const size = lineupSize(Object.keys(game.players).length);
  $("starters-hint").textContent =
    `Choose ${size} players (${starterPicks.length} chosen). ` +
    `Tap Done without choosing anyone to let the app pick ${size} at random.`;
  const list = $("starters-list");
  list.replaceChildren();
  for (const number of sortedNumbers(game.players)) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = playerLabel(number);
    button.classList.toggle("chosen", starterPicks.includes(number));
    button.addEventListener("click", () => {
      const i = starterPicks.indexOf(number);
      if (i >= 0) starterPicks.splice(i, 1);
      else if (starterPicks.length < size) starterPicks.push(number);
      renderStarters();
    });
    list.append(button);
  }
  $("starters-done").disabled = starterPicks.length !== 0 && starterPicks.length !== size;
}

function saveStarters() {
  const random = starterPicks.length === 0;
  const lineup = random ? randomLineup(sortedNumbers(game.players)) : [...starterPicks].sort();
  if (game.rotation) game.rotation.onCourt = lineup;
  else game.rotation = newRotation(lineup, teamScore());
  // Unless the user picks another quarter, the game starts with Q1.
  const startsQ1 = game.rotation.quarter === null;
  if (startsQ1) startQuarter(game.rotation, 1, teamScore(), 0);
  saveCurrent();
  refreshTable();
  $("starters-dialog").close();
  setStatus(`Starting 5${random ? " (picked at random)" : ""}: ${numbersText(lineup)}${startsQ1 ? " - Q1 started, clock at 10:00" : ""}`);
}

let subOut = [];
let subIn = [];

function openSub() {
  if (!hasPlayers()) return;
  if (!game.rotation) {
    alert("Set the starting 5 first with the Starting 5 button.");
    return;
  }
  if (game.rotation.quarter === null) {
    alert("Choose the quarter first with the Quarter button.");
    return;
  }
  cancelAction();
  subOut = [];
  subIn = [];
  renderSubLists();
  $("sub-pick").hidden = false;
  $("sub-time").hidden = true;
  $("sub-dialog").showModal();
}

function subChangesText() {
  const lines = subIn.map((n, i) =>
    i < subOut.length ? `${playerLabel(subOut[i])} out, ${playerLabel(n)} in` : `${playerLabel(n)} in`
  );
  for (const n of subOut.slice(subIn.length)) lines.push(`${playerLabel(n)} out - choose who comes in`);
  return lines.join("\n");
}

function renderSubLists() {
  const rot = game.rotation;
  const fill = (listId, numbers, picks) => {
    const list = $(listId);
    list.replaceChildren();
    for (const number of numbers) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = playerLabel(number);
      const i = picks.indexOf(number);
      button.classList.toggle("chosen", i >= 0);
      if (i >= 0) button.dataset.order = i + 1;
      button.addEventListener("click", () => {
        if (i >= 0) picks.splice(i, 1);
        else picks.push(number);
        renderSubLists();
      });
      list.append(button);
    }
  };
  fill("sub-court", rot.onCourt, subOut);
  fill("sub-bench", sortedNumbers(game.players).filter((n) => !rot.onCourt.includes(n)), subIn);
  const problem = substitutionProblem(rot, subOut, subIn);
  const changes = subChangesText();
  $("sub-summary").textContent = changes || "No changes chosen - Done only updates the time and score.";
  if (problem && !subOut.slice(subIn.length).length) $("sub-summary").textContent += `\n${problem}`;
  $("sub-done").disabled = !!problem;
}

function showSubTime() {
  const rot = game.rotation;
  $("sub-changes").textContent = subChangesText() || "No substitutions";
  $("sub-clock-label").textContent = `Time left in Q${rot.quarter} (last entered ${formatClock(rot.clock)})`;
  $("sub-min").value = "";
  $("sub-sec").value = "";
  $("sub-opp").value = String(rot.opp);
  $("sub-error").textContent = "";
  $("sub-pick").hidden = true;
  $("sub-time").hidden = false;
  $("sub-min").focus();
}

function saveSub() {
  const rot = game.rotation;
  const minutes = parseWhole($("sub-min").value, 10);
  const seconds = $("sub-sec").value.trim() ? parseWhole($("sub-sec").value, 59) : 0;
  if (minutes === null || seconds === null) {
    $("sub-error").textContent = "Enter the time left, for example 6 : 30.";
    return;
  }
  const clock = minutes * 60 + seconds;
  if (clock > rot.clock) {
    $("sub-error").textContent = `The time left can't be more than ${formatClock(rot.clock)}, the last time entered.`;
    return;
  }
  const opp = readScore("sub-opp", "sub-error");
  if (opp === null) return;
  const changes = subChangesText().replace(/\n/g, ", ");
  substitute(rot, subOut, subIn, teamScore(), opp, clock);
  saveCurrent();
  refreshTable();
  $("sub-dialog").close();
  const when = `Q${rot.quarter} ${formatClock(clock)}`;
  setStatus(changes ? `SUB at ${when}: ${changes}` : `Time and score updated: ${when}, opponent ${opp}`);
}

// ---- Ending a game ----

function uniqueStem(stem, games) {
  const taken = new Set(games.map((g) => g.stem));
  let candidate = stem;
  for (let suffix = 2; taken.has(candidate); suffix++) candidate = `${stem}_${suffix}`;
  return candidate;
}

function endGame() {
  cancelAction();
  const rot = game.rotation;
  const t = teams();
  let text = `${t.my || "My team"}: ${teamScore()}`;
  if (rot && rot.quarter !== null) text += `\nThe time left in Q${rot.quarter} is counted as played.`;
  $("end-score").textContent = text;
  $("end-opp-label").textContent = `${t.opp || "Opponent"} final score`;
  $("end-opp").value = String(game.finalOpp ?? rot?.opp ?? "");
  $("end-error").textContent = "";
  $("end-dialog").showModal();
}

function confirmEnd() {
  const opp = readScore("end-opp", "end-error");
  if (opp === null) return;
  $("end-dialog").close();
  finishGame(opp);
}

function finishGame(opp) {
  const score = teamScore();
  const playing = game.rotation ? finishRotation(game.rotation, score, opp) : null;
  const t = teams();
  const games = loadGames();
  // A continued game updates its original report instead of adding a second one.
  const resumedIndex = games.findIndex((g) => g.stem === game.resumedStem);
  const finished = {
    stem: resumedIndex >= 0 ? game.resumedStem : uniqueStem(gameFileStem(new Date(), t), games),
    text: finalTableText(game.players, game.names, `Basketball Stats - Final\n${scoreLine(t, score, opp)}`, playing),
    players: structuredClone(game.players),
    names: { ...game.names },
    shots: structuredClone(game.shots),
    teams: { ...t, myScore: score, oppScore: opp },
  };
  if (playing) {
    finished.playing = playing;
    // Continue game picks up from here, before the quarter was played out.
    finished.liveRotation = structuredClone(game.rotation);
  }
  if (resumedIndex >= 0) games[resumedIndex] = finished;
  else games.unshift(finished);
  saveGames(games);
  delete game.resumedStem;
  game.endedStem = finished.stem;
  saveCurrent();
  showFinal(finished, false, resumedIndex >= 0);
}

function showFinal(finished, fromHistory, updated = false) {
  shownGame = finished;
  $("final-text").textContent = finished.text;
  let note;
  if (fromHistory) note = `${finished.stem} - saved in Past games`;
  else if (updated) note = `Report ${finished.stem} updated in Past games.`;
  else note = `Saved in Past games as ${finished.stem}.`;
  if (!fromHistory) note += " Use Share / Save to keep a copy in Files, Mail or WhatsApp.";
  $("final-note").textContent = note;
  $("final-delete").hidden = !fromHistory;
  $("final-continue").hidden = !finished.players;
  $("final-close").textContent = fromHistory ? "Back" : "New game";
  $("final-close").dataset.mode = fromHistory ? "back" : "new";
  setupShotMapControls(finished);
  $("game-screen").hidden = true;
  $("final-screen").hidden = false;
}

// ---- Shot map (finished game) ----

function setupShotMapControls(finished) {
  // Games saved before the shot map existed have no player data to draw.
  $("map-controls").hidden = !finished.shots;
  showStatSheet();
  if (!finished.shots) return;
  const select = $("map-filter");
  select.replaceChildren(new Option("Team", "TEAM"));
  for (const number of sortedNumbers(finished.players)) {
    const name = finished.names[number];
    select.append(new Option(name ? `#${number} ${name}` : `#${number}`, number));
  }
}

function showStatSheet() {
  $("final-map").hidden = true;
  $("final-text").hidden = false;
  $("map-toggle").textContent = "Show shot map";
  $("map-note").textContent = "";
}

function toggleShotMap() {
  if (!$("final-map").hidden) {
    showStatSheet();
    return;
  }
  $("final-map").hidden = false;
  $("final-text").hidden = true;
  $("map-toggle").textContent = "Show stat sheet";
  renderFinalShotMap();
}

function renderFinalShotMap() {
  if ($("final-map").hidden) return;
  const choice = $("map-filter").value;
  const { players, shots: allShots } = shownGame;
  const shots = choice === "TEAM" ? allShots : allShots.filter((s) => s.n === choice);
  const stats = choice === "TEAM" ? teamTotals(players) : players[choice];
  const layer = drawCourt($("final-court"), { freeThrowMark: false });
  for (const s of spreadShots(shots)) drawShot(layer, s.cx, s.cy, s.made);
  drawFreeThrowLabel(layer, `FT ${stats.ft_made}/${stats.ft_made + stats.ft_missed}`);

  const made = shots.filter((s) => s.made).length;
  const attempts = stats.fg2_made + stats.fg2_missed + stats.fg3_made + stats.fg3_missed;
  let note = `Field goals on the map: ${made}/${shots.length}`;
  const unmapped = attempts - shots.length;
  if (unmapped > 0) note += ` (${unmapped} more recorded with the stat buttons, not shown)`;
  $("map-note").textContent = note;
}

function showGameScreen() {
  shownGame = null;
  $("final-screen").hidden = true;
  $("game-screen").hidden = false;
}

function onFinalClose() {
  if ($("final-close").dataset.mode === "back") {
    showGameScreen();
    return;
  }
  openGameDialog(false);
}

let dialogHome = true;

function setDialogHome(home) {
  dialogHome = home;
  $("ng-home").classList.toggle("primary", home);
  $("ng-away").classList.toggle("primary", !home);
}

// New game: my team from the roster or the last game, opponent blank, home game.
// Editing: the names of the game being recorded.
function openGameDialog(editing) {
  cancelAction();
  const t = editing ? teams() : { my: localStorage.getItem(MY_TEAM_KEY) || teams().my, opp: "", home: true };
  $("ng-title").textContent = editing ? "Teams" : "New game";
  $("ng-my").value = t.my;
  $("ng-opp").value = t.opp;
  setDialogHome(t.home !== false);
  $("ng-keep-prompt").hidden = editing;
  $("ng-new-buttons").hidden = editing;
  $("ng-edit-buttons").hidden = !editing;
  // A disabled hidden button can't be triggered by Enter in a text box.
  for (const b of $("ng-new-buttons").querySelectorAll("button")) b.disabled = editing;
  for (const b of $("ng-edit-buttons").querySelectorAll("button")) b.disabled = !editing;
  $("new-game-dialog").returnValue = "";
  $("new-game-dialog").showModal();
}

function onNewGameClosed() {
  const choice = $("new-game-dialog").returnValue;
  if (!["keep", "empty", "save"].includes(choice)) return;
  const chosenTeams = { my: $("ng-my").value.trim(), opp: $("ng-opp").value.trim(), home: dialogHome };
  if (chosenTeams.my) localStorage.setItem(MY_TEAM_KEY, chosenTeams.my);
  if (choice === "keep") {
    for (const number of Object.keys(game.players)) game.players[number] = newStats();
    game.shots = [];
    delete game.endedStem;
    delete game.rotation;
    delete game.finalOpp;
  } else if (choice === "empty") {
    game = { players: {}, names: {}, shots: [] };
  }
  game.teams = chosenTeams;
  saveCurrent();
  refreshTable();
  if (choice === "save") {
    setStatus(`Teams: ${$("game-name").textContent}`);
    return;
  }
  setStatus(choice === "keep" ? "New game - same players, stats reset" : "New game - add players or load a roster");
  showGameScreen();
}

// ---- Share / Save ----

const SHARE_GROUPS = {
  images: { title: "Images (JPG)", checked: true },
  text: { title: "Text table", checked: false },
  app: {
    title: "For another Basketball Stats user",
    note: "They open it in the app with Past games → Import report…",
    checked: false,
  },
};
let shareFiles = new Map(); // file name -> File, prepared when the dialog opens

// The files are prepared before Share is tapped: Safari only allows sharing
// straight from a tap, not after a long wait.
async function openShareDialog() {
  const report = shownGame;
  const entries = reportFiles(report);
  const list = $("share-list");
  list.replaceChildren();
  let group = null;
  for (const entry of entries) {
    if (entry.group !== group) {
      group = entry.group;
      const heading = document.createElement("h3");
      heading.textContent = SHARE_GROUPS[group].title;
      list.append(heading);
      if (SHARE_GROUPS[group].note) {
        const note = document.createElement("p");
        note.className = "note";
        note.textContent = SHARE_GROUPS[group].note;
        list.append(note);
      }
    }
    const label = document.createElement("label");
    const box = document.createElement("input");
    box.type = "checkbox";
    box.value = entry.name;
    box.checked = SHARE_GROUPS[group].checked;
    box.addEventListener("change", updateShareButton);
    label.append(box, entry.name);
    list.append(label);
  }
  shareFiles = new Map();
  $("share-go").disabled = true;
  $("share-status").textContent = "Preparing files…";
  $("share-dialog").showModal();
  try {
    for (const entry of entries) {
      if (shownGame !== report || !$("share-dialog").open) return;
      shareFiles.set(entry.name, await entry.build());
    }
  } catch (e) {
    $("share-status").textContent = `Could not prepare the files: ${e.message}`;
    return;
  }
  $("share-status").textContent = "";
  updateShareButton();
}

function selectedShareNames() {
  return [...$("share-list").querySelectorAll("input:checked")].map((box) => box.value);
}

function updateShareButton() {
  const count = selectedShareNames().length;
  const ready = shareFiles.size === $("share-list").querySelectorAll("input").length;
  $("share-go").disabled = !ready || count === 0;
  $("share-go").textContent = count === 1 ? "Share 1 file" : `Share ${count} files`;
}

function selectAllShare(checked) {
  for (const box of $("share-list").querySelectorAll("input")) box.checked = checked;
  updateShareButton();
}

async function shareSelected() {
  const files = selectedShareNames().map((name) => shareFiles.get(name));
  if (navigator.canShare?.({ files })) {
    try {
      await navigator.share({ files, title: shownGame.stem });
      $("share-dialog").close();
    } catch (e) {
      if (e.name !== "AbortError") alert(`Could not share: ${e.message}`);
    }
    return;
  }
  // Browsers without file sharing (for example on a computer) download the files instead.
  for (const file of files) {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(file);
    link.download = file.name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
    await new Promise((r) => setTimeout(r, 300));
  }
  $("share-dialog").close();
}

// ---- Import a report from another user ----

async function onImportChosen() {
  const file = $("import-file").files[0];
  $("import-file").value = "";
  if (!file) return;
  let report;
  try {
    report = parseReport(await file.text());
  } catch (e) {
    alert(e.message);
    return;
  }
  const games = loadGames();
  const existing = games.find((g) => g.stem === report.stem);
  if (existing && existing.text === report.text) {
    alert(`${report.stem} is already in Past games.`);
    $("games-dialog").close();
    showFinal(existing, true);
    return;
  }
  report.stem = uniqueStem(report.stem, games);
  games.unshift(report);
  saveGames(games);
  $("games-dialog").close();
  showFinal(report, true);
  $("final-note").textContent = `Imported ${report.stem} - saved in Past games.`;
}

async function copyShown() {
  try {
    await navigator.clipboard.writeText(shownGame.text);
    $("final-note").textContent = "Table copied - paste it into Notes, Mail or WhatsApp.";
  } catch {
    alert("Could not copy the table.");
  }
}

function deleteShown() {
  if (!confirm(`Delete ${shownGame.stem}? This cannot be undone.`)) return;
  saveGames(loadGames().filter((g) => g.stem !== shownGame.stem));
  showGameScreen();
}

// ---- Continuing an ended game ----

function hasRecordedStats(g) {
  return g.shots.length > 0 || Object.values(g.players).some((s) => Object.values(s).some((v) => v > 0));
}

function continueShown() {
  const report = shownGame;
  const sameGame = game.endedStem === report.stem;
  if (!sameGame && !game.endedStem && hasRecordedStats(game)) {
    const ok = confirm(
      `Continue ${report.stem}?\n\nThe game you are recording now has not been ended and will be replaced. ` +
        "End it first if you want to keep it."
    );
    if (!ok) return;
  }
  game = {
    players: structuredClone(report.players),
    names: { ...report.names },
    shots: structuredClone(report.shots),
    resumedStem: report.stem,
  };
  if (report.liveRotation) game.rotation = structuredClone(report.liveRotation);
  if (report.teams) {
    const { my, opp, home, oppScore } = report.teams;
    game.teams = { my, opp, home };
    game.finalOpp = oppScore;
  }
  saveCurrent();
  refreshTable();
  setStatus(`Continuing ${report.stem} - End game will update its report.`);
  showGameScreen();
}

// ---- Past games and merging ----

function openPastGames() {
  cancelAction();
  const games = loadGames();
  const list = $("games-list");
  list.replaceChildren();
  $("games-empty").hidden = games.length > 0;
  $("games-hint").hidden = games.length === 0;
  for (const g of games) {
    const row = document.createElement("div");
    row.className = "game-row";
    const label = document.createElement("label");
    const box = document.createElement("input");
    box.type = "checkbox";
    box.value = g.stem;
    // Games saved before shot maps have no per-player data to add up.
    box.disabled = !g.players;
    box.addEventListener("change", updateMergeButton);
    label.append(box);
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = g.mergedFrom ? `${g.stem} (merged)` : g.stem;
    button.addEventListener("click", () => {
      $("games-dialog").close();
      showFinal(g, true);
    });
    row.append(label, button);
    list.append(row);
  }
  updateMergeButton();
  $("games-dialog").showModal();
}

function selectedGameStems() {
  return [...$("games-list").querySelectorAll("input:checked")].map((box) => box.value);
}

function updateMergeButton() {
  const count = selectedGameStems().length;
  $("merge-games").disabled = count < 2;
  $("merge-games").textContent = count >= 2 ? `Merge ${count} games` : "Merge selected";
}

function mergeSelected() {
  const stems = selectedGameStems();
  const games = loadGames();
  // Past games are stored newest first, so player names come from the latest game.
  const chosen = games.filter((g) => stems.includes(g.stem));
  const { players, names, shots, playing, playingGames } = mergeGames(chosen);
  const oldestFirst = chosen.map((g) => g.stem).reverse();
  let title = `Basketball Stats - Merged report\nGames: ${oldestFirst.join(", ")}`;
  if (playing && playingGames < chosen.length) {
    title += `\nMinutes and +/- from ${playingGames} of ${chosen.length} games`;
  }
  const merged = {
    stem: uniqueStem(gameFileStem(new Date()).replace("game_", "merged_"), games),
    text: finalTableText(players, names, title, playing),
    players,
    names,
    shots,
    mergedFrom: oldestFirst,
  };
  if (playing) merged.playing = playing;
  games.unshift(merged);
  saveGames(games);
  $("games-dialog").close();
  showFinal(merged, true);
  $("final-note").textContent = `Merged ${oldestFirst.length} games into ${merged.stem} - saved in Past games.`;
}

// ---- Startup ----

buildActionButtons();
refreshTable();
setShotMapOpen(localStorage.getItem(SHOT_MAP_KEY) === "open");
const endedGame = game.endedStem && loadGames().find((g) => g.stem === game.endedStem);
if (endedGame) showFinal(endedGame, false);
else if (Object.keys(game.players).length) setStatus("Game in progress restored - keep recording.");

$("add-player").addEventListener("click", openAddPlayer);
$("add-dialog").addEventListener("close", onAddPlayerClosed);
$("load-roster").addEventListener("click", () => $("roster-file").click());
$("roster-file").addEventListener("change", onRosterChosen);
$("remove").addEventListener("click", toggleRemove);
$("picker-cancel").addEventListener("click", cancelAction);
$("end-game").addEventListener("click", endGame);
$("past-games").addEventListener("click", openPastGames);
$("final-past-games").addEventListener("click", openPastGames);
$("final-share").addEventListener("click", openShareDialog);
$("share-go").addEventListener("click", shareSelected);
$("share-cancel").addEventListener("click", () => $("share-dialog").close());
$("share-all").addEventListener("click", () => selectAllShare(true));
$("share-none").addEventListener("click", () => selectAllShare(false));
$("import-report").addEventListener("click", () => $("import-file").click());
$("import-file").addEventListener("change", onImportChosen);
$("final-copy").addEventListener("click", copyShown);
$("final-delete").addEventListener("click", deleteShown);
$("final-continue").addEventListener("click", continueShown);
$("merge-games").addEventListener("click", mergeSelected);
$("final-close").addEventListener("click", onFinalClose);
$("new-game-dialog").addEventListener("close", onNewGameClosed);
$("open-shot-map").addEventListener("click", toggleCourtPanel);
$("game-name").addEventListener("click", () => openGameDialog(true));
$("ng-home").addEventListener("click", () => setDialogHome(true));
$("ng-away").addEventListener("click", () => setDialogHome(false));
$("quarter").addEventListener("click", openQuarter);
$("quarter-cancel").addEventListener("click", () => $("quarter-dialog").close());
$("starters").addEventListener("click", openStarters);
$("starters-done").addEventListener("click", saveStarters);
$("starters-cancel").addEventListener("click", () => $("starters-dialog").close());
$("sub").addEventListener("click", openSub);
$("sub-done").addEventListener("click", showSubTime);
$("sub-back").addEventListener("click", () => {
  $("sub-time").hidden = true;
  $("sub-pick").hidden = false;
});
$("sub-save").addEventListener("click", saveSub);
$("sub-cancel").addEventListener("click", () => $("sub-dialog").close());
$("sub-cancel-time").addEventListener("click", () => $("sub-dialog").close());
$("end-confirm").addEventListener("click", confirmEnd);
$("end-cancel").addEventListener("click", () => $("end-dialog").close());
$("court").addEventListener("click", onCourtTap);
$("shot-made").addEventListener("click", () => chooseShotResult(true));
$("shot-missed").addEventListener("click", () => chooseShotResult(false));
$("shot-back").addEventListener("click", showShotResultStep);
$("shot-cancel").addEventListener("click", () => $("shot-dialog").close());
$("shot-dialog").addEventListener("close", () => {
  pendingShot = null;
});
$("map-toggle").addEventListener("click", toggleShotMap);
$("map-filter").addEventListener("change", renderFinalShotMap);
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !document.querySelector("dialog[open]")) cancelAction();
});

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("service-worker.js");
}
