// FIBA half court in metres. Origin at the left corner of the baseline, y grows toward half court.

export const COURT_WIDTH = 15;
export const COURT_LENGTH = 14;
const MARGIN = 0.5;
export const VIEW_BOX = [-MARGIN, -MARGIN, COURT_WIDTH + 2 * MARGIN, COURT_LENGTH + 2 * MARGIN];

const CENTER_X = COURT_WIDTH / 2;
export const BASKET = { x: CENTER_X, y: 1.575 };
const THREE_RADIUS = 6.75;
// FIBA puts the corner line 0.9 m from the sideline; 1.5 m leaves room to tap a corner 3.
const CORNER_OFFSET = 1.5;
const CORNER_HALF_WIDTH = CENTER_X - CORNER_OFFSET;
const CORNER_END_Y = BASKET.y + Math.sqrt(THREE_RADIUS ** 2 - CORNER_HALF_WIDTH ** 2);
const LANE_HALF_WIDTH = 2.45;
const FT_LINE_Y = 5.8;
const FT_CIRCLE_RADIUS = 1.8;
export const FT_SPOT = { x: CENTER_X, y: FT_LINE_Y };
const FT_TAP_RADIUS = 0.6;
export const SHOT_RADIUS = 0.22;
const SPREAD_RADIUS = 0.25;

const SVG_NS = "http://www.w3.org/2000/svg";

export function insideCourt(x, y) {
  return x >= 0 && x <= COURT_WIDTH && y >= 0 && y <= COURT_LENGTH;
}

// A tap on the strip just outside the court lines counts as a shot from the edge of the court.
// Returns null for taps outside the drawing.
export function snapToCourt(x, y) {
  const [vx, vy, vw, vh] = VIEW_BOX;
  if (x < vx || x > vx + vw || y < vy || y > vy + vh) return null;
  return { x: Math.min(Math.max(x, 0), COURT_WIDTH), y: Math.min(Math.max(y, 0), COURT_LENGTH) };
}

export function isFreeThrowSpot(x, y) {
  return Math.hypot(x - FT_SPOT.x, y - FT_SPOT.y) <= FT_TAP_RADIUS;
}

// A shot on the line is a 2-pointer: the line belongs to the 2-point area.
export function isThreePointer(x, y) {
  if (y <= CORNER_END_Y) return Math.abs(x - CENTER_X) > CORNER_HALF_WIDTH;
  return Math.hypot(x - BASKET.x, y - BASKET.y) > THREE_RADIUS;
}

// Converts a tap position to court metres, allowing for the centred letterboxing
// that the default preserveAspectRatio (xMidYMid meet) adds when the box is not 16:15.
export function clientToCourt(svg, clientX, clientY) {
  const rect = svg.getBoundingClientRect();
  const [vx, vy, vw, vh] = VIEW_BOX;
  const scale = Math.min(rect.width / vw, rect.height / vh);
  const left = rect.left + (rect.width - vw * scale) / 2;
  const top = rect.top + (rect.height - vh * scale) / 2;
  return {
    x: vx + (clientX - left) / scale,
    y: vy + (clientY - top) / scale,
  };
}

// Shots taken from exactly the same spot are spread around it so each one stays visible.
export function spreadShots(shots) {
  const groups = new Map();
  for (const shot of shots) {
    const key = `${shot.x},${shot.y}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(shot);
  }
  const placed = [];
  for (const group of groups.values()) {
    group.forEach((shot, i) => {
      if (group.length === 1) {
        placed.push({ ...shot, cx: shot.x, cy: shot.y });
        return;
      }
      const angle = (2 * Math.PI * i) / group.length - Math.PI / 2;
      placed.push({
        ...shot,
        cx: shot.x + SPREAD_RADIUS * Math.cos(angle),
        cy: shot.y + SPREAD_RADIUS * Math.sin(angle),
      });
    });
  }
  return placed;
}

function el(name, attrs, parent) {
  const node = document.createElementNS(SVG_NS, name);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (parent) parent.append(node);
  return node;
}

const rectPath = (x, y, w, h) => `M${x} ${y} h${w} v${h} h${-w} Z`;
const circlePath = (cx, cy, r) => `M${cx - r} ${cy} a${r} ${r} 0 1 0 ${2 * r} 0 a${r} ${r} 0 1 0 ${-2 * r} 0`;

// Court markings as SVG path data, shared by the on-screen SVG and the exported images.
// Kinds: floor, lane, line, dashed, three, backboard, rim.
export function courtPaths() {
  const [vx, vy, vw, vh] = VIEW_BOX;
  const ftLeft = CENTER_X - FT_CIRCLE_RADIUS;
  const ftRight = CENTER_X + FT_CIRCLE_RADIUS;
  const left = CORNER_OFFSET;
  const right = COURT_WIDTH - CORNER_OFFSET;
  const r = FT_CIRCLE_RADIUS;
  return [
    { kind: "floor", d: rectPath(vx, vy, vw, vh) },
    { kind: "line", d: rectPath(0, 0, COURT_WIDTH, COURT_LENGTH) },
    { kind: "lane", d: rectPath(CENTER_X - LANE_HALF_WIDTH, 0, 2 * LANE_HALF_WIDTH, FT_LINE_Y) },
    { kind: "line", d: `M${ftLeft} ${FT_LINE_Y} A${r} ${r} 0 0 0 ${ftRight} ${FT_LINE_Y}` },
    { kind: "dashed", d: `M${ftLeft} ${FT_LINE_Y} A${r} ${r} 0 0 1 ${ftRight} ${FT_LINE_Y}` },
    {
      kind: "three",
      d: `M${left} 0 L${left} ${CORNER_END_Y} A${THREE_RADIUS} ${THREE_RADIUS} 0 0 0 ${right} ${CORNER_END_Y} L${right} 0`,
    },
    { kind: "line", d: `M6.25 1.2 L6.25 ${BASKET.y} A1.25 1.25 0 0 0 8.75 ${BASKET.y} L8.75 1.2` },
    { kind: "line", d: `M${CENTER_X - 1.8} ${COURT_LENGTH} A1.8 1.8 0 0 1 ${CENTER_X + 1.8} ${COURT_LENGTH}` },
    { kind: "backboard", d: `M${CENTER_X - 0.9} 1.2 L${CENTER_X + 0.9} 1.2` },
    { kind: "rim", d: circlePath(BASKET.x, BASKET.y, 0.225) },
  ];
}

const SVG_CLASSES = { lane: "court-lane", dashed: "dashed", three: "three-line", backboard: "backboard", line: "" };

export function drawCourt(svg, { freeThrowMark = true } = {}) {
  svg.replaceChildren();
  svg.setAttribute("viewBox", VIEW_BOX.join(" "));
  const lines = el("g", { class: "court-lines" });
  for (const { kind, d } of courtPaths()) {
    if (kind === "floor") el("path", { d, class: "court-floor" }, svg);
    else if (kind === "rim") el("path", { d, class: "rim" }, svg);
    else el("path", { d, class: SVG_CLASSES[kind] }, lines);
    if (kind === "floor") svg.append(lines);
  }
  if (freeThrowMark) {
    const mark = el("g", { class: "ft-mark" }, svg);
    const d = 0.3;
    el("circle", { cx: FT_SPOT.x, cy: FT_SPOT.y, r: FT_TAP_RADIUS, class: "ft-target" }, mark);
    el("line", { x1: FT_SPOT.x - d, y1: FT_SPOT.y - d, x2: FT_SPOT.x + d, y2: FT_SPOT.y + d }, mark);
    el("line", { x1: FT_SPOT.x - d, y1: FT_SPOT.y + d, x2: FT_SPOT.x + d, y2: FT_SPOT.y - d }, mark);
  }
  return el("g", { class: "court-marks" }, svg);
}

export function drawShot(layer, x, y, made, className = "shot") {
  return el("circle", { cx: x, cy: y, r: SHOT_RADIUS, class: `${className} ${made ? "made" : "missed"}` }, layer);
}

export function drawFreeThrowLabel(layer, text) {
  const label = el("g", { class: "ft-label" }, layer);
  el("rect", { x: FT_SPOT.x - 1.3, y: FT_SPOT.y - 0.42, width: 2.6, height: 0.84, rx: 0.2 }, label);
  const t = el("text", { x: FT_SPOT.x, y: FT_SPOT.y + 0.02 }, label);
  t.textContent = text;
  return label;
}
