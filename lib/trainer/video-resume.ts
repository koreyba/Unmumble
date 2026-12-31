type Player = {
  ready: boolean;
  playing: boolean;
  canPlay: boolean;
  canMove: boolean;
  position: number | null;
};

type Step =
  | { kind: "wait" | "play" | "done" | "unsupported" }
  | { kind: "move"; delta: number; attempt: number }
  | { kind: "failed"; attempts: number };

const MAX_MOVES = 3;

/** Only an observed timestamp from the verified video can confirm a seek. */
export function createVideoResume(target: number, resumeDelta: (target: number, current: number) => number | null) {
  let pending = Number.isFinite(target) && target > 0;
  let verified = false;
  let observed: number | null = null;
  let requestedPlay = false;
  let awaitingMove = false;
  let attempts = 0;
  let blocked = false;

  function clear() {
    pending = false;
    verified = false;
    requestedPlay = false;
    awaitingMove = false;
    attempts = 0;
  }

  function next({ ready, playing, canPlay, canMove, position }: Player): Step {
    if (!verified) return { kind: "wait" };
    if (position !== null) {
      observed = position;
      awaitingMove = false;
    }
    const delta = observed === null ? null : resumeDelta(target, observed);
    if (observed !== null && delta === null) return { kind: "done" };
    if (!ready) return { kind: "wait" };
    if (!playing) return { kind: canPlay && !requestedPlay ? "play" : "wait" };
    if (delta === null || awaitingMove) return { kind: "wait" };
    if (!canMove) return { kind: "unsupported" };
    if (attempts >= MAX_MOVES) {
      blocked = true;
      return { kind: "failed", attempts };
    }
    return { kind: "move", delta, attempt: ++attempts };
  }

  return {
    next, clear,
    verify() { verified = true; },
    sent(command: "move" | "play") {
      if (command === "move") awaitingMove = true;
      else requestedPlay = true;
    },
    reset(seconds: number) {
      clear();
      target = seconds;
      pending = Number.isFinite(seconds) && seconds > 0;
      observed = null;
      blocked = false;
    },
    get pending() { return pending; },
    get blocksProgress() { return pending || blocked; },
  };
}
