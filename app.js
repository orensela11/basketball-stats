import {
  ACTION_ROWS,
  finalTableText,
  gameFileStem,
  mergeGames,
  newStats,
  normalizeNumber,
  parseRoster,
  sortedNumbers,
  tableColumns,
  tableRow,
  teamTotals,
} from "./stats.js";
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
const COLUMNS = tableColumns(true, true);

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
  for (const col of COLUMNS) {
    const th = document.createElement("th");
    th.textContent = col;
    if (col === "Name") th.className = "name";
    tr.append(th);
  }
  $("stats-table").tHead.append(tr);
}

function appendRow(tbody, values, className) {
  const tr = document.createElement("tr");
  if (className) tr.className = className;
  values.forEach((v, i) => {
    const td = document.createElement("td");
    td.textContent = v;
    if (COLUMNS[i] === "Name") td.className = "name";
    tr.append(td);
  });
  tbody.append(tr);
}

function refreshTable() {
  const tbody = $("stats-table").tBodies[0];
  tbody.replaceChildren();
  for (const number of sortedNumbers(game.players)) {
    appendRow(tbody, tableRow(number, game.players[number], game.names, true));
  }
  appendRow(tbody, tableRow("TEAM", teamTotals(game.players), game.names, true), "team");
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

function showPicker() {
  const [label] = pending;
  $("picker-prompt").textContent = removeMode ? `Remove ${label} from whom?` : `Who gets: ${label}?`;
  const buttons = $("picker-buttons");
  buttons.replaceChildren();
  for (const number of sortedNumbers(game.players)) {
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
  for (const number of sortedNumbers(game.players)) {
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
  const { players, problems } = parseRoster(text);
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
  setStatus(summary);
  if (problems.length) alert(`${summary}.\n\nSkipped lines:\n${problems.join("\n")}`);
  else if (!players.length) alert("No players found in the file.");
}

// ---- Ending a game ----

function uniqueStem(stem, games) {
  const taken = new Set(games.map((g) => g.stem));
  let candidate = stem;
  for (let suffix = 2; taken.has(candidate); suffix++) candidate = `${stem}_${suffix}`;
  return candidate;
}

function endGame() {
  if (!confirm("End the game and show the final table?")) return;
  cancelAction();
  const games = loadGames();
  // A continued game updates its original report instead of adding a second one.
  const resumedIndex = games.findIndex((g) => g.stem === game.resumedStem);
  const finished = {
    stem: resumedIndex >= 0 ? game.resumedStem : uniqueStem(gameFileStem(new Date()), games),
    text: finalTableText(game.players, game.names),
    players: structuredClone(game.players),
    names: { ...game.names },
    shots: structuredClone(game.shots),
  };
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
  $("new-game-dialog").returnValue = "";
  $("new-game-dialog").showModal();
}

function onNewGameClosed() {
  const choice = $("new-game-dialog").returnValue;
  if (choice !== "keep" && choice !== "empty") return;
  if (choice === "keep") {
    for (const number of Object.keys(game.players)) game.players[number] = newStats();
    game.shots = [];
    delete game.endedStem;
  } else {
    game = { players: {}, names: {}, shots: [] };
  }
  saveCurrent();
  refreshTable();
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
  const { players, names, shots } = mergeGames(chosen);
  const oldestFirst = chosen.map((g) => g.stem).reverse();
  const merged = {
    stem: uniqueStem(gameFileStem(new Date()).replace("game_", "merged_"), games),
    text: finalTableText(players, names, `Basketball Stats - Merged report\nGames: ${oldestFirst.join(", ")}`),
    players,
    names,
    shots,
    mergedFrom: oldestFirst,
  };
  games.unshift(merged);
  saveGames(games);
  $("games-dialog").close();
  showFinal(merged, true);
  $("final-note").textContent = `Merged ${oldestFirst.length} games into ${merged.stem} - saved in Past games.`;
}

// ---- Startup ----

buildTableHeader();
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
