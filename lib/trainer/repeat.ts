type Caption = { id: string; videoId: string };
type Return = Caption & { attempts: number; aim: number | null; landed: boolean };
type Reason = "repeat-return" | "repeat-correction" | "repeat-timeout";
type Player = {
  current(): Caption | null;
  busy(): boolean;
  speed(): number;
  send(target: Caption, time: number | null, neighbor: Caption | null, reason: Reason): { aim?: number | null } | false;
  render(): void;
  trace(type: string, detail: object): void;
  token(id: string): string;
};

const OVERSHOOT_MS = 400;
const RETURN_MS = 10_000;
const MAX_SEEK_LAG = 1.5;
const MAX_CORRECTIONS = 2;
const APPROACH_SECONDS = 3;

export function nextLanding(start: number | null, position: number | null, attempts: number) {
  if (start !== null && position !== null && position < start && start - position <= APPROACH_SECONDS) {
    return "approaching";
  }
  return attempts <= MAX_CORRECTIONS ? "correct" : "follow";
}

function sameCaption(a: Caption | null, b: Caption) {
  return a?.videoId === b.videoId && a?.id === b.id;
}

/** One live cycle owns the end-of-caption, tail and landing timers. The toggle belongs to the UI. */
export function createRepeat(player: Player, { clock = window, tailSeconds = 0.25 } = {}) {
  let armed: Caption | null = null;
  let returning: Return | null = null;
  let lag: number | null = null;
  let overshootTimer: number | undefined;
  let returnTimer: number | undefined;
  let tailTimer: number | undefined;

  function disarm() {
    clock.clearTimeout(overshootTimer);
    overshootTimer = undefined;
    armed = null;
  }

  function cancelReturn() {
    clock.clearTimeout(returnTimer);
    clock.clearTimeout(tailTimer);
    returnTimer = tailTimer = undefined;
    returning = null;
  }

  function start(target: Caption, time: number | null, neighbor: Caption | null, reason: Reason) {
    const attempts = returning && sameCaption(returning, target) ? returning.attempts + 1 : 1;
    cancelReturn();
    const cycle: Return = { id: target.id, videoId: target.videoId, attempts, aim: null, landed: false };
    returning = cycle;
    function send(position: number | null) {
      if (returning !== cycle) return false;
      const current = player.current();
      const action = current && sameCaption(current, cycle) && player.send(current, position, neighbor, reason);
      if (!action) {
        cancelReturn();
        return false;
      }
      if (returning !== cycle) return true;
      cycle.aim = action.aim ?? null;
      returnTimer = clock.setTimeout(() => {
        if (returning !== cycle) return;
        returnTimer = undefined;
        returning = null;
        player.trace("repeat.return-timeout", {});
        player.render();
      }, RETURN_MS);
      return true;
    }

    if (reason === "repeat-return" && tailSeconds > 0 && time !== null) {
      const speed = Number(player.speed());
      tailTimer = clock.setTimeout(() => {
        tailTimer = undefined;
        send(time + tailSeconds);
        player.render();
      }, tailSeconds / (speed > 0 ? speed : 1) * 1000);
      return true;
    }
    return send(time);
  }

  function arm(target: Caption) {
    disarm();
    armed = target;
    overshootTimer = clock.setTimeout(() => {
      overshootTimer = undefined;
      armed = null;
      const current = player.current();
      if (!current || !sameCaption(current, target) || returning || player.busy()) return;
      player.trace("repeat.overshoot-timeout", { caption: player.token(target.id) });
      start(current, null, null, "repeat-timeout");
      player.render();
    }, OVERSHOOT_MS);
  }

  function landed(position: number | null) {
    if (!returning || returning.landed) return;
    returning.landed = true;
    if (returning.aim === null || position === null) return;
    const observed = position - returning.aim;
    if (observed < 0 || observed > MAX_SEEK_LAG) return;
    lag = lag === null ? observed : (lag + observed) / 2;
    player.trace("repeat.seek-lag", {
      observed: Math.round(observed * 1000) / 1000, lag: Math.round(lag * 1000) / 1000,
    });
  }

  return {
    arm, disarm, cancelReturn, start, landed,
    clear() { disarm(); cancelReturn(); },
    get armedId() { return armed?.id ?? ""; },
    get returning() { return returning; },
    get lag() { return lag; },
  };
}
