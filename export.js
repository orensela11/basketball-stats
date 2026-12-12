// Builds the files offered by Share / Save: JPG images of the stat sheet and shot maps,
// the text table, and a report file another copy of the app can import.
import { playingFor, safeFileName, sortedNumbers, tableColumns, tableRow, teamTotals } from "./stats.js";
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

export { safeFileName };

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
    if (hasScoreChart(report)) {
      files.push({
        name: `final_stat_sheet_with_score_chart_${stem}.jpg`,
        group: "images",
        build: () => statSheetWithChartJpeg(report),
      });
      files.push({ name: `score_chart_${stem}.jpg`, group: "images", build: () => scoreChartJpeg(report) });
    }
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
  const { stem, text, players, names, shots, mergedFrom, playing, liveRotation, teams } = report;
  return JSON.stringify({
    app: REPORT_APP,
    version: REPORT_VERSION,
    report: { stem, text, players, names, shots, mergedFrom, playing, liveRotation, teams },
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
  if (r.teams && typeof r.teams.my === "string" && typeof r.teams.opp === "string") report.teams = r.teams;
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
  const { canvas } = statSheetCanvas(report);
  return canvasToJpeg(canvas, `final_stat_sheet_${report.stem}.jpg`);
}

export async function statSheetWithChartJpeg(report) {
  const { canvas, ctx, sheetHeight } = statSheetCanvas(report, CHART_HEIGHT + 20);
  drawScoreChart(ctx, report, 40, sheetHeight + 10, canvas.width - 80);
  return canvasToJpeg(canvas, `final_stat_sheet_with_score_chart_${report.stem}.jpg`);
}

export async function scoreChartJpeg(report) {
  const margin = 40;
  const title = titleLines(report);
  const headerHeight = 54 + 36 * title.length + 24;
  const { canvas, ctx } = newCanvas(1600 + 2 * margin, margin + headerHeight + CHART_HEIGHT + margin);
  drawHeader(ctx, title, report.stem, margin, margin);
  drawScoreChart(ctx, report, margin, margin + headerHeight, 1600);
  return canvasToJpeg(canvas, `score_chart_${report.stem}.jpg`);
}

// The table image; `extraHeight` leaves room below it for the score chart.
function statSheetCanvas(report, extraHeight = 0) {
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
  const sheetHeight = margin + headerHeight + rowHeight * (rows.length + 2) + margin;
  const { canvas, ctx } = newCanvas(tableWidth + 2 * margin, sheetHeight + extraHeight);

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
  return { canvas, ctx, sheetHeight };
}

// ---- Score over time ----

const ORANGE = "#e8742c";
const CHART_LINE = "#d5d8e0";
const CHART_TITLE = 90;
const SCORE_PANEL = 430;
const PANEL_GAP = 30;
const LEAD_PANEL = 170;
const TIME_AXIS = 70;
const CHART_HEIGHT = CHART_TITLE + SCORE_PANEL + PANEL_GAP + LEAD_PANEL + TIME_AXIS;

// Needs the score from at least two moments of the game (start and end).
export function hasScoreChart(report) {
  return (report.playing?.timeline?.length ?? 0) >= 2;
}

function niceStep(range, steps) {
  return [5, 10, 20, 25, 50].find((s) => range / s <= steps) ?? 100;
}

// Two panels sharing one time axis: both teams' scores, and our lead (green) or deficit (red).
function drawScoreChart(ctx, report, x0, top, width) {
  const points = report.playing.timeline.map((p) => ({ ...p, min: p.t / 60 }));
  const myName = report.teams?.my || "My team";
  const oppName = report.teams?.opp || "Opponent";
  const firstQuarter = Math.floor(points[0].min / 10);
  const lastQuarter = Math.max(firstQuarter + 1, Math.ceil(points.at(-1).min / 10));
  const [tMin, tMax] = [firstQuarter * 10, lastQuarter * 10];
  const left = x0 + 70;
  const right = x0 + width - 20;
  const x = (min) => left + ((min - tMin) / (tMax - tMin)) * (right - left);

  ctx.save();
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillStyle = NAVY;
  ctx.font = `700 32px ${FONT}`;
  ctx.fillText("Score during the game", x0, top);
  ctx.font = `400 22px ${FONT}`;
  ctx.fillStyle = GREY;
  ctx.fillText("Dots: score entered at each SUB and quarter end. Lines join them.", x0, top + 44);
  const home = report.teams?.home !== false;
  let lx = right;
  ctx.font = `600 22px ${FONT}`;
  for (const [label, color] of [[oppName + (home ? "" : " (home)"), ORANGE], [myName + (home ? " (home)" : ""), NAVY]]) {
    lx -= ctx.measureText(label).width;
    ctx.fillStyle = "#1b1f27";
    ctx.fillText(label, lx, top + 8);
    ctx.fillStyle = color;
    ctx.fillRect(lx - 44, top + 18, 34, 6);
    lx -= 80;
  }

  const top1 = top + CHART_TITLE;
  const top2 = top1 + SCORE_PANEL + PANEL_GAP;
  const bottom = top2 + LEAD_PANEL;

  // Quarter bands with the number of subs in each
  for (let q = firstQuarter; q < lastQuarter; q++) {
    if (q % 2 === 1) {
      ctx.fillStyle = "#f6f7fa";
      ctx.fillRect(x(q * 10), top1, x(q * 10 + 10) - x(q * 10), bottom - top1);
    }
    const subs = points.filter((p) => p.kind === "sub" && p.min > q * 10 && p.min <= q * 10 + 10).length;
    ctx.textAlign = "center";
    ctx.fillStyle = GREY;
    ctx.font = `700 22px ${FONT}`;
    ctx.fillText(`Q${q + 1}`, x(q * 10 + 5), top1 + 8);
    ctx.font = `400 18px ${FONT}`;
    ctx.fillText(`${subs} sub${subs === 1 ? "" : "s"}`, x(q * 10 + 5), top1 + 36);
  }

  // Score panel
  const highest = Math.max(10, ...points.map((p) => Math.max(p.us, p.them)));
  const scoreStep = niceStep(highest, 10);
  const maxScore = Math.ceil(highest / scoreStep) * scoreStep;
  const y1 = (v) => top1 + SCORE_PANEL - (v / maxScore) * (SCORE_PANEL - 70);
  ctx.font = `400 18px ${FONT}`;
  ctx.textBaseline = "middle";
  ctx.textAlign = "right";
  for (let v = 0; v <= maxScore; v += scoreStep) {
    ctx.strokeStyle = CHART_LINE;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(left, y1(v));
    ctx.lineTo(right, y1(v));
    ctx.stroke();
    ctx.fillStyle = GREY;
    ctx.fillText(String(v), left - 12, y1(v));
  }
  ctx.strokeStyle = "#9aa1b0";
  ctx.setLineDash([6, 6]);
  for (let q = firstQuarter + 1; q < lastQuarter; q++) {
    ctx.beginPath();
    ctx.moveTo(x(q * 10), top1);
    ctx.lineTo(x(q * 10), bottom);
    ctx.stroke();
  }
  ctx.setLineDash([]);

  const series = (key, color) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = 4;
    ctx.lineJoin = "round";
    ctx.beginPath();
    points.forEach((p, i) => (i ? ctx.lineTo(x(p.min), y1(p[key])) : ctx.moveTo(x(p.min), y1(p[key]))));
    ctx.stroke();
    for (const p of points) {
      ctx.beginPath();
      ctx.arc(x(p.min), y1(p[key]), p.kind === "end" ? 7 : 5, 0, 2 * Math.PI);
      ctx.fillStyle = p.kind === "end" ? color : "#fff";
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = color;
      ctx.stroke();
    }
  };
  series("them", ORANGE);
  series("us", NAVY);

  ctx.font = `700 20px ${FONT}`;
  ctx.textAlign = "center";
  for (const p of points.filter((p) => p.kind === "end")) {
    const label = `${p.us}-${p.them}`;
    const w = ctx.measureText(label).width + 16;
    const tx = Math.min(Math.max(x(p.min), left + w / 2), right - w / 2);
    const ty = y1(Math.max(p.us, p.them)) - 32;
    ctx.fillStyle = "#fff";
    ctx.strokeStyle = NAVY;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(tx - w / 2, ty - 15, w, 30, 8);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = NAVY;
    ctx.fillText(label, tx, ty + 1);
  }

  // Lead panel
  const leads = points.map((p) => p.us - p.them);
  const maxLead = Math.max(4, Math.ceil(Math.max(...leads.map(Math.abs)) / 4) * 4);
  const y2 = (v) => top2 + LEAD_PANEL / 2 - (v / maxLead) * (LEAD_PANEL / 2 - 10);
  ctx.font = `400 18px ${FONT}`;
  ctx.textAlign = "right";
  for (const v of [-maxLead, -maxLead / 2, 0, maxLead / 2, maxLead]) {
    ctx.strokeStyle = v === 0 ? "#9aa1b0" : CHART_LINE;
    ctx.lineWidth = v === 0 ? 2 : 1;
    ctx.beginPath();
    ctx.moveTo(left, y2(v));
    ctx.lineTo(right, y2(v));
    ctx.stroke();
    ctx.fillStyle = GREY;
    ctx.fillText(v > 0 ? `+${v}` : String(v), left - 12, y2(v));
  }
  ctx.save();
  ctx.translate(x0 + 4, top2 + LEAD_PANEL / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.textAlign = "center";
  ctx.font = `600 18px ${FONT}`;
  ctx.fillText("Lead", 0, 0);
  ctx.restore();

  const area = new Path2D();
  area.moveTo(x(points[0].min), y2(0));
  points.forEach((p, i) => area.lineTo(x(p.min), y2(leads[i])));
  area.lineTo(x(points.at(-1).min), y2(0));
  area.closePath();
  for (const [from, to, color] of [[top2, y2(0), "rgba(39, 174, 96, 0.75)"], [y2(0), bottom, "rgba(214, 48, 49, 0.75)"]]) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(left, from, right - left, to - from);
    ctx.clip();
    ctx.fillStyle = color;
    ctx.fill(area);
    ctx.restore();
  }
  ctx.font = `600 18px ${FONT}`;
  ctx.textAlign = "center";
  const best = Math.max(...leads);
  const worst = Math.min(...leads);
  const labelAt = (text, i, dy, color) => {
    const half = ctx.measureText(text).width / 2;
    ctx.fillStyle = color;
    ctx.fillText(text, Math.min(Math.max(x(points[i].min), left + half), right - half), y2(leads[i]) + dy);
  };
  if (best > 0) labelAt(`biggest lead +${best}`, leads.indexOf(best), -16, "#1e7d46");
  if (worst < 0) labelAt(`biggest deficit ${worst}`, leads.indexOf(worst), 18, "#9c2122");

  ctx.fillStyle = GREY;
  ctx.font = `400 18px ${FONT}`;
  ctx.textBaseline = "top";
  for (let t = tMin; t <= tMax; t += 5) ctx.fillText(String(t), x(t), bottom + 10);
  ctx.fillText("Minutes played in the game", (left + right) / 2, bottom + 38);
  ctx.restore();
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
