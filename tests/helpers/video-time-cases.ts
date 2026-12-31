// Inputs supported by JSON and existing clients. Keep Number() coercion during extraction.
export const videoTimeCases: [input: unknown, seconds: number | null][] = [
  [undefined, null], [null, null], ["", null], [" \t ", null], ["unknown", null],
  [-0.01, null], ["-1", null], [0, 0], ["0", 0], [1.25, 1.25], [" 2.5 ", 2.5],
  [604_800, 604_800], ["604800.01", null], [604_801, null], [false, 0], [true, 1],
];
