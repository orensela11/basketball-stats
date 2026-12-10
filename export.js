// Builds the files offered by Share / Save: JPG images of the stat sheet and shot maps,
// the text table, and a report file another copy of the app can import.
import { playingFor, sortedNumbers, tableColumns, tableRow, teamTotals } from "./stats.js";
import { FT_SPOT, SHOT_RADIUS, VIEW_BOX, courtPaths, spreadShots } from "./court.js";

const FONT = "-apple-system, BlinkMacSystemFont, 'Helvetica Neue', Helvetica, Arial, sans-serif";
const NAVY = "#1d2a44";
const GREY = "#555c6b";
const REPORT_APP = "basketball-stats";
const REPORT_VERSION = 1;

const COURT_STYLE = {
  floor: { fill: "#f1dcb4" },
  lane: { fill: "#e3c89a", stroke: NAVY, width: 0.06 },
  line: { stroke: NAVY, width: 0.06 },
  dashed: { stroke: NAVY, width: 0.06, dash: [0.3, 0.25] },
  three: { stroke: NAVY, width: 0.08 },
  backboard: { stroke: NAVY, width: 0.1 },
  rim: { stroke: "#e8742c", width: 0.07 },
};
const SHOT_STYLE = {
  true: { fill: "rgba(39, 174, 96, 0.85)", stroke: "#1e7d46" },
  false: { fill: "rgba(214, 48, 49, 0.85)", stroke: "#9c2122" },
};

// Keeps letters in any language (Hebrew names stay readable) but drops characters
// that are not allowed in file names.
export function safeFileName(text) {
  return text.trim().replace(/[\\/:*?"<>|]+/g, "").replace(/\s+/g, "_");
}

function playerFilePart(number, names) {
  return names[number] ? safeFileName(`${number}_${names[number]}`) : number;
}

function playerTitle(number, names) {
  return names[number] ? `#${number} ${names[number]}` : `#${number}`;
}

// The files Share / Save offers for a report, in display order. `build` creates the File.
export function reportFiles(report) {
  const { stem } = report;
  const files = [];
  if (report.players) {
    files.push({ name: `final_stat_sheet_${stem}.jpg`, group: "images", build: () => statSheetJpeg(report) });
    files.push({ name: `team_shot_map_${stem}.jpg`, group: "images", build: () => shotMapJpeg(report, "TEAM") });
    for (const number of sortedNumbers(report.players)) {
      files.push({
        name: `${playerFilePart(number, report.names)}_shot_map_${stem}.jpg`,
        group: "images",
        build: () => shotMapJpeg(report, number),
      });
    }
  }
  files.push({
    name: `final_stat_sheet_${stem}.txt`,
    group: "text",
    build: async () => new File([report.text + "\n"], `final_stat_sheet_${stem}.txt`, { type: "text/plain" }),
  });
  files.push({
    name: `app_report_${stem}.json`,
    group: "app",
    build: async () => new File([serializeReport(report)], `app_report_${stem}.json`, { type: "application/json" }),
  });
  return files;
}

// ---- Report file for another copy of the app ----

export function serializeReport(report) {
  const { stem, text, players, names, shots, mergedFrom, playing, liveRotation } = report;
  return JSON.stringify({
    app: REPORT_APP,
    version: REPORT_VERSION,
    report: { stem, text, players, names, shots, mergedFrom, playing, liveRotation },
  });
}

// Returns the report, or throws an Error with a message for the user.
export function parseReport(content) {
  let data;
  try {
    data = JSON.parse(content);
  } catch {
    throw new Error("This file is not a Basketball Stats report.");
  }
  if (data?.app !== REPORT_APP || !data.report) throw new Error("This file is not a Basketball Stats report.");
  if (data.version > REPORT_VERSION) throw new Error("This report was made by a newer version of the app. Update the app and try again.");
  const r = data.report;
  if (typeof r.stem !== "string" || typeof r.text !== "string") throw new Error("The report file is damaged.");
  const report = { stem: r.stem, text: r.text };
  if (r.players && r.names && Array.isArray(r.shots)) {
    report.players = r.players;
    report.names = r.names;
    report.shots = r.shots;
    if (r.playing?.seconds && r.playing.plusMinus) report.playing = r.playing;
    if (r.liveRotation?.onCourt) report.liveRotation = r.liveRotation;
  }
  if (Array.isArray(r.mergedFrom)) report.mergedFrom = r.mergedFrom;
  return report;
}

// ---- Images ----

function canvasToJpeg(canvas, name) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(new File([blob], name, { type: "image/jpeg" })) : reject(new Error("Could not create the image."))),
      "image/jpeg",
      0.92
    );
  });
}

function newCanvas(width, height) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(width);
  canvas.height = Math.ceil(height);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  return { canvas, ctx };
}

// Title lines are the report text before the table (merged reports have two).
function titleLines(report) {
  return report.text.split("\n\n")[0].split("\n");
}

function drawHeader(ctx, lines, subtitle, x, y) {
  ctx.textBaseline = "top";
  ctx.textAlign = "left";
  ctx.fillStyle = NAVY;
  ctx.font = `700 40px ${FONT}`;
  ctx.fillText(lines[0], x, y);
  let line = y + 54;
  ctx.font = `400 26px ${FONT}`;
  ctx.fillStyle = GREY;
  for (const extra of [...lines.slice(1), subtitle]) {
    ctx.fillText(extra, x, line);
    line += 36;
  }
  return line;
}

export async function statSheetJpeg(report) {
  const { players, names, stem, playing } = report;
  const columns = tableColumns(true, true, !!playing);
  const time = (label) => (playing ? playingFor(playing, label) : null);
  const rows = sortedNumbers(players).map((n) => tableRow(n, players[n], names, true, time(n)));
  const team = tableRow("TEAM", teamTotals(players), names, true, time("TEAM"));
  const fontSize = 26;
  const pad = 16;
  const rowHeight = 50;
  const margin = 40;

  const measure = newCanvas(10, 10).ctx;
  measure.font = `700 ${fontSize}px ${FONT}`;
  const widths = columns.map((col, i) =>
    Math.max(...[col, ...rows.map((r) => r[i]), team[i]].map((v) => measure.measureText(v).width)) + 2 * pad
  );
  const tableWidth = widths.reduce((a, b) => a + b, 0);
  const title = titleLines(report);
  const headerHeight = 54 + 36 * title.length + 24;
  const height = margin + headerHeight + rowHeight * (rows.length + 2) + margin;
  const { canvas, ctx } = newCanvas(tableWidth + 2 * margin, height);

  drawHeader(ctx, title, stem, margin, margin);
  let y = margin + headerHeight;
  const drawRow = (values, { bg, color = "#1b1f27", weight = 400 }) => {
    if (bg) {
      ctx.fillStyle = bg;
      ctx.fillRect(margin, y, tableWidth, rowHeight);
    }
    ctx.font = `${weight} ${fontSize}px ${FONT}`;
    ctx.fillStyle = color;
    ctx.textBaseline = "middle";
    let x = margin;
    values.forEach((v, i) => {
      const left = columns[i] === "Name";
      ctx.textAlign = left ? "left" : "center";
      ctx.fillText(v, left ? x + pad : x + widths[i] / 2, y + rowHeight / 2);
      x += widths[i];
    });
    ctx.fillStyle = "#d5d8e0";
    ctx.fillRect(margin, y + rowHeight - 1, tableWidth, 1);
    y += rowHeight;
  };
  drawRow(columns, { bg: NAVY, color: "#fff", weight: 700 });
  rows.forEach((r, i) => drawRow(r, { bg: i % 2 ? "#f6f7fa" : null }));
  ctx.fillStyle = NAVY;
  ctx.fillRect(margin, y, tableWidth, 2);
  drawRow(team, { bg: "#eef0f5", weight: 700 });
  return canvasToJpeg(canvas, `final_stat_sheet_${stem}.jpg`);
}

function drawCourtOnCanvas(ctx, x, y, width) {
  const [vx, vy, vw] = VIEW_BOX;
  const scale = width / vw;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.translate(-vx, -vy);
  for (const { kind, d } of courtPaths()) {
    const style = COURT_STYLE[kind];
    const path = new Path2D(d);
    if (style.fill) {
      ctx.fillStyle = style.fill;
      ctx.fill(path);
    }
    if (style.stroke) {
      ctx.strokeStyle = style.stroke;
      ctx.lineWidth = style.width;
      ctx.setLineDash(style.dash ?? []);
      ctx.stroke(path);
    }
  }
  ctx.setLineDash([]);
  return scale;
}

export async function shotMapJpeg(report, choice) {
  const { players, names, stem } = report;
  const shots = choice === "TEAM" ? report.shots : report.shots.filter((s) => s.n === choice);
  const stats = choice === "TEAM" ? teamTotals(players) : players[choice];
  const width = 1200;
  const margin = 40;
  const courtHeight = (width * VIEW_BOX[3]) / VIEW_BOX[2];
  const headerHeight = 54 + 36 + 30;
  const footerHeight = 70;
  const { canvas, ctx } = newCanvas(width + 2 * margin, margin + headerHeight + courtHeight + footerHeight + margin);

  const title = choice === "TEAM" ? "Team shot map" : `${playerTitle(choice, names)} - shot map`;
  drawHeader(ctx, [title], stem, margin, margin);
  const top = margin + headerHeight;
  drawCourtOnCanvas(ctx, margin, top, width);

  for (const s of spreadShots(shots)) {
    const style = SHOT_STYLE[s.made];
    ctx.beginPath();
    ctx.arc(s.cx, s.cy, SHOT_RADIUS, 0, 2 * Math.PI);
    ctx.fillStyle = style.fill;
    ctx.fill();
    ctx.strokeStyle = style.stroke;
    ctx.lineWidth = 0.05;
    ctx.stroke();
  }
  const ftText = `FT ${stats.ft_made}/${stats.ft_made + stats.ft_missed}`;
  ctx.beginPath();
  ctx.roundRect(FT_SPOT.x - 1.3, FT_SPOT.y - 0.42, 2.6, 0.84, 0.2);
  ctx.fillStyle = "#fff";
  ctx.fill();
  ctx.strokeStyle = NAVY;
  ctx.lineWidth = 0.05;
  ctx.stroke();
  ctx.restore();

  // Text is drawn in pixels: tiny fonts in metre units render badly on some devices.
  const scale = width / VIEW_BOX[2];
  ctx.fillStyle = NAVY;
  ctx.font = `700 ${Math.round(0.5 * scale)}px ${FONT}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(ftText, margin + (FT_SPOT.x - VIEW_BOX[0]) * scale, top + (FT_SPOT.y - VIEW_BOX[1]) * scale);

  const made = shots.filter((s) => s.made).length;
  const attempts = stats.fg2_made + stats.fg2_missed + stats.fg3_made + stats.fg3_missed;
  let note = `Field goals on the map: ${made}/${shots.length}   |   Free throws: ${stats.ft_made}/${stats.ft_made + stats.ft_missed}`;
  if (attempts > shots.length) note += `   |   ${attempts - shots.length} FG without location`;
  ctx.font = `400 26px ${FONT}`;
  ctx.fillStyle = GREY;
  ctx.textAlign = "left";
  ctx.fillText(note, margin, top + courtHeight + footerHeight / 2);
  return canvasToJpeg(canvas, `${choice === "TEAM" ? "team" : playerFilePart(choice, names)}_shot_map_${stem}.jpg`);
}
