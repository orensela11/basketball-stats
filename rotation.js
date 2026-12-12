// Minutes and plus/minus. The clock only moves when the user enters the time left
// (at a substitution, a new quarter or the end of the game); players on the court
// are credited with the time and score change since the previous entry.

export const QUARTER_SECONDS = 600;
export const LINEUP_SIZE = 5;

export function lineupSize(playerCount) {
  return Math.min(LINEUP_SIZE, playerCount);
}

export function newRotation(onCourt, teamScore) {
  return {
    quarter: null,
    clock: QUARTER_SECONDS,
    onCourt: [...onCourt],
    team: teamScore,
    opp: 0,
    seconds: {},
    plusMinus: {},
    teamPlusMinus: 0,
  };
}

export function randomLineup(numbers, random = Math.random) {
  const pool = [...numbers];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, lineupSize(pool.length)).sort();
}

// The starting 5 can change until the clock has run.
export function hasStarted(rot) {
  return rot.quarter !== null && (rot.quarter > 1 || rot.clock < QUARTER_SECONDS);
}

function settle(rot, teamScore, opp, clock) {
  const played = rot.clock - clock;
  const swing = teamScore - rot.team - (opp - rot.opp);
  for (const n of rot.onCourt) {
    rot.seconds[n] = (rot.seconds[n] ?? 0) + played;
    rot.plusMinus[n] = (rot.plusMinus[n] ?? 0) + swing;
  }
  rot.teamPlusMinus += swing;
  rot.clock = clock;
  rot.team = teamScore;
  rot.opp = opp;
}

// Whether moving to `quarter` counts the rest of the running quarter as played.
// A quarter whose clock was never entered only counts when moving to the next one:
// choosing another quarter right after the starting 5 means the game is picked up there.
export function quarterPlaysOut(rot, quarter) {
  if (rot.quarter === null || quarter === rot.quarter) return false;
  return rot.clock < QUARTER_SECONDS || quarter === rot.quarter + 1;
}

// ---- Score over time ----
// rot.timeline holds the score each time it is entered: {t: game seconds from the start
// of Q1, us, them, kind: "start" | "sub" | "end"}.

function gameSeconds(quarter, clock) {
  return (quarter - 1) * QUARTER_SECONDS + QUARTER_SECONDS - clock;
}

function addPoint(rot, kind) {
  rot.timeline ??= [];
  rot.timeline.push({ t: gameSeconds(rot.quarter, rot.clock), us: rot.team, them: rot.opp, kind });
}

// Choosing the running quarter again only puts the clock back to 10:00.
export function startQuarter(rot, quarter, teamScore, opp) {
  const leaving = rot.quarter !== null && quarter !== rot.quarter;
  const pickUp = rot.quarter === null || (leaving && !quarterPlaysOut(rot, quarter));
  if (pickUp) {
    rot.team = teamScore;
    rot.opp = opp;
    rot.timeline = [];
  } else {
    settle(rot, teamScore, opp, leaving ? 0 : rot.clock);
    if (leaving) addPoint(rot, "end");
  }
  const restart = !leaving && !pickUp;
  rot.quarter = quarter;
  rot.clock = QUARTER_SECONDS;
  const start = gameSeconds(quarter, QUARTER_SECONDS);
  if (restart) rot.timeline = (rot.timeline ?? []).filter((p) => p.t <= start);
  if (pickUp || rot.timeline.at(-1)?.t !== start) addPoint(rot, "start");
}

// `out[i]` is replaced by `in[i]`; extra players coming in fill empty places.
export function substitutionProblem(rot, out, comingIn) {
  if (out.length > comingIn.length) return "Choose a bench player for every player going out.";
  if (rot.onCourt.length - out.length + comingIn.length > LINEUP_SIZE) {
    return "Choose a court player for every bench player coming in.";
  }
  return null;
}

export function substitute(rot, out, comingIn, teamScore, opp, clock) {
  settle(rot, teamScore, opp, clock);
  addPoint(rot, "sub");
  const onCourt = [...rot.onCourt];
  out.forEach((n, i) => (onCourt[onCourt.indexOf(n)] = comingIn[i]));
  onCourt.push(...comingIn.slice(out.length));
  rot.onCourt = onCourt.sort();
}

// What the table shows during the game: team points scored since the last entry
// already count for the players on the court.
export function liveTotals(rot, teamScore) {
  const plusMinus = { ...rot.plusMinus };
  let teamPlusMinus = rot.teamPlusMinus;
  if (rot.quarter !== null) {
    const swing = teamScore - rot.team;
    for (const n of rot.onCourt) plusMinus[n] = (plusMinus[n] ?? 0) + swing;
    teamPlusMinus += swing;
  }
  return { seconds: { ...rot.seconds }, plusMinus, teamPlusMinus, opponent: rot.opp };
}

// Final minutes and plus/minus, with the current quarter played out to 0:00.
// Null if no quarter was started.
export function finishRotation(rot, teamScore, opp) {
  if (rot.quarter === null) return null;
  const done = structuredClone(rot);
  settle(done, teamScore, opp, 0);
  addPoint(done, "end");
  return {
    seconds: done.seconds,
    plusMinus: done.plusMinus,
    teamPlusMinus: done.teamPlusMinus,
    opponent: opp,
    timeline: done.timeline,
  };
}

export function formatClock(seconds) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export function formatPlusMinus(value) {
  return value > 0 ? `+${value}` : String(value);
}

// Whole number from a text box, or null.
export function parseWhole(text, max) {
  const t = String(text).trim();
  if (!/^\d+$/.test(t)) return null;
  const v = Number(t);
  return v <= max ? v : null;
}
