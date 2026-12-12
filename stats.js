// Stat model and table rendering. Mirrors basketball_stats.py and basketball_stats_gui.py.
import { formatClock, formatPlusMinus } from "./rotation.js";

export const COUNTERS = [
  "fg2_made", "fg2_missed", "fg3_made", "fg3_missed", "ft_made", "ft_missed",
  "def_reb", "off_reb", "turnovers", "assists", "steals", "blocks", "fouls",
];

export const ACTION_ROWS = [
  [
    ["FG made", "fg2_made"],
    ["FG missed", "fg2_missed"],
    ["3P made", "fg3_made"],
    ["3P missed", "fg3_missed"],
    ["FT made", "ft_made"],
    ["FT missed", "ft_missed"],
  ],
  [
    ["Def rebound", "def_reb"],
    ["Off rebound", "off_reb"],
    ["Assist", "assists"],
    ["Turnover", "turnovers"],
    ["Steal", "steals"],
    ["Block", "blocks"],
    ["Foul", "fouls"],
  ],
];

const COLUMNS = ["Player", "FG", "3P", "FT", "DR", "OR", "TR", "TO", "AST", "ST", "BLK", "PF", "PTS"];
const MIN_WIDTHS = { Player: 6, FG: 5, "3P": 5, FT: 5 };

export function newStats() {
  return Object.fromEntries(COUNTERS.map((c) => [c, 0]));
}

export function points(s) {
  return 2 * s.fg2_made + 3 * s.fg3_made + s.ft_made;
}

export function teamTotals(players) {
  const team = newStats();
  for (const s of Object.values(players)) {
    for (const c of COUNTERS) team[c] += s[c];
  }
  return team;
}

function shooting(made, missed) {
  return `${made}/${made + missed}`;
}

// Python's f"{v:.1f}" rounds exact ties to even (56.25 -> 56.2); toFixed(1) rounds them up.
function toFixed1(v) {
  const [whole, frac] = v.toFixed(60).split(".");
  let tenths = BigInt(whole + frac[0]);
  const rest = frac.slice(1);
  const half = "5".padEnd(rest.length, "0");
  if (rest > half || (rest === half && tenths % 2n === 1n)) tenths += 1n;
  const digits = tenths.toString().padStart(2, "0");
  return `${digits.slice(0, -1)}.${digits.slice(-1)}`;
}

function percentage(made, missed) {
  const attempts = made + missed;
  return attempts ? `${toFixed1((100 * made) / attempts)}%` : "-";
}

export function tableColumns(withNames = false, withPercentages = false, withPlaying = false) {
  const columns = [...COLUMNS];
  if (withPercentages) {
    columns.splice(columns.indexOf("FG") + 1, 0, "FG%");
    columns.splice(columns.indexOf("3P") + 1, 0, "3P%");
    columns.splice(columns.indexOf("FT") + 1, 0, "FT%");
  }
  if (withNames) columns.splice(1, 0, "Name");
  if (withPlaying) {
    columns.splice(withNames ? 2 : 1, 0, "MIN");
    columns.push("+/-");
  }
  return columns;
}

// Minutes and plus/minus for one table row. The TEAM row shows the total minutes
// played and the score margin while minutes were tracked.
export function playingFor(playing, label) {
  if (label === "TEAM") {
    const seconds = Object.values(playing.seconds).reduce((a, b) => a + b, 0);
    return { seconds, plusMinus: playing.teamPlusMinus };
  }
  return { seconds: playing.seconds[label] ?? 0, plusMinus: playing.plusMinus[label] ?? 0 };
}

export function tableRow(label, s, names = null, withPercentages = false, time = null) {
  const values = [
    label,
    shooting(s.fg2_made, s.fg2_missed),
    shooting(s.fg3_made, s.fg3_missed),
    shooting(s.ft_made, s.ft_missed),
    String(s.def_reb),
    String(s.off_reb),
    String(s.def_reb + s.off_reb),
    String(s.turnovers),
    String(s.assists),
    String(s.steals),
    String(s.blocks),
    String(s.fouls),
    String(points(s)),
  ];
  if (withPercentages) {
    values.splice(2, 0, percentage(s.fg2_made, s.fg2_missed));
    values.splice(4, 0, percentage(s.fg3_made, s.fg3_missed));
    values.splice(6, 0, percentage(s.ft_made, s.ft_missed));
  }
  if (names !== null) values.splice(1, 0, names[label] ?? "");
  if (time) {
    values.splice(names !== null ? 2 : 1, 0, formatClock(time.seconds));
    values.push(formatPlusMinus(time.plusMinus));
  }
  return values;
}

export function sortedNumbers(players) {
  return Object.keys(players).sort();
}

export function renderTable(players, names = null, withPercentages = false, playing = null) {
  const columns = tableColumns(names !== null, withPercentages, !!playing);
  const time = (label) => (playing ? playingFor(playing, label) : null);
  const rows = sortedNumbers(players).map((n) => tableRow(n, players[n], names, withPercentages, time(n)));
  const team = tableRow("TEAM", teamTotals(players), names, withPercentages, time("TEAM"));
  const all = [...rows, team];
  const widths = columns.map((col, i) =>
    Math.max(col.length, MIN_WIDTHS[col] ?? 0, ...all.map((r) => r[i].length))
  );
  const border = (ch) => "+" + widths.map((w) => ch.repeat(w + 2)).join("+") + "+";
  const line = (values) => "| " + values.map((v, i) => v.padEnd(widths[i])).join(" | ") + " |";

  const lines = [border("-"), line(columns), border("=")];
  for (const r of rows) lines.push(line(r), border("-"));
  if (rows.length) lines[lines.length - 1] = border("=");
  lines.push(line(team), border("-"));
  return lines.join("\n");
}

export function finalTableText(players, names, title = "Basketball Stats - Final", playing = null) {
  return `${title}\n\n` + renderTable(players, names, true, playing);
}

// Adds up finished games player by player (matched by number). A player's name comes
// from the first game in `games` that has one. Minutes and plus/minus come from the
// games where they were tracked (`playingGames` of them), null if none.
export function mergeGames(games) {
  const players = {};
  const names = {};
  const shots = [];
  let playing = null;
  let playingGames = 0;
  for (const g of games) {
    for (const [number, stats] of Object.entries(g.players)) {
      players[number] ??= newStats();
      for (const c of COUNTERS) players[number][c] += stats[c] ?? 0;
      if (g.names[number] && !names[number]) names[number] = g.names[number];
    }
    shots.push(...g.shots);
    if (g.playing) {
      playing ??= { seconds: {}, plusMinus: {}, teamPlusMinus: 0 };
      playingGames += 1;
      for (const [n, v] of Object.entries(g.playing.seconds)) playing.seconds[n] = (playing.seconds[n] ?? 0) + v;
      for (const [n, v] of Object.entries(g.playing.plusMinus)) playing.plusMinus[n] = (playing.plusMinus[n] ?? 0) + v;
      playing.teamPlusMinus += g.playing.teamPlusMinus;
    }
  }
  return { players, names, shots, playing, playingGames };
}

export function normalizeNumber(text) {
  text = text.trim();
  if (!/^\d{1,2}$/.test(text)) return null;
  return text.padStart(2, "0");
}

function parseCsvLine(line) {
  const fields = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        quoted = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ",") {
      fields.push(field);
      field = "";
    } else {
      field += ch;
    }
  }
  fields.push(field);
  return fields;
}

const COLUMN_HEADER = /^(no\.?|nr\.?|num\.?|number|player|players|jersey|מס'?|מספר)$/i;

// Same rules as parse_roster in basketball_stats_gui.py, except that a first line that is
// not a player and not a column header ("number,name") is the team name.
// Returns {players: [[number, name]], problems, team}.
export function parseRoster(text) {
  const players = [];
  const problems = [];
  const seen = new Set();
  let first = true;
  let team = "";
  text.replace(/^\uFEFF/, "").split(/\r\n|\r|\n/).forEach((raw, index) => {
    const lineNo = index + 1;
    const fields = parseCsvLine(raw);
    if (!fields.join("").trim() || fields[0].trim().startsWith("#")) return;
    const number = normalizeNumber(fields[0]);
    if (number === null) {
      if (!first) problems.push(`line ${lineNo}: '${fields[0].trim()}' is not a number 00-99`);
      else if (!COLUMN_HEADER.test(fields[0].trim())) team = fields.map((f) => f.trim()).filter(Boolean).join(", ");
      first = false;
      return;
    }
    first = false;
    const name = fields.slice(1).map((f) => f.trim()).filter(Boolean).join(", ");
    if (seen.has(number)) {
      problems.push(`line ${lineNo}: player #${number} appears more than once`);
      return;
    }
    seen.add(number);
    players.push([number, name]);
  });
  return { players, problems, team };
}

// Keeps letters in any language (Hebrew names stay readable) but drops characters
// that are not allowed in file names.
export function safeFileName(text) {
  return text.trim().replace(/[\\/:*?"<>|]+/g, "").replace(/\s+/g, "_");
}

// "<my team>_vs_<opponent>_<date>" when the teams are named, else "game_<date>_<time>".
export function gameFileStem(date, teams = null) {
  const p = (n) => String(n).padStart(2, "0");
  const day = `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
  const my = safeFileName(teams?.my ?? "");
  const opp = safeFileName(teams?.opp ?? "");
  if (!my && !opp) return `game_${day}_${p(date.getHours())}${p(date.getMinutes())}`;
  return opp ? `${my || "my_team"}_vs_${opp}_${day}` : `${my}_${day}`;
}

// Home team first: "Lions 78 - 65 Tigers".
export function scoreLine(teams, myScore, oppScore) {
  const my = [teams.my || "My team", myScore];
  const opp = [teams.opp || "Opponent", oppScore];
  const [home, away] = teams.home === false ? [opp, my] : [my, opp];
  return `${home[0]} ${home[1]} - ${away[1]} ${away[0]}`;
}
