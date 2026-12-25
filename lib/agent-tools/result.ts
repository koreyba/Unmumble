export type ToolResult =
  | { ok: true; data: Record<string, unknown>; text?: string }
  | { ok: false; message: string };

/** An expected refusal. The message tells the model how to correct the call. */
export function fail(message: string): ToolResult {
  return { ok: false, message };
}

/** Pass `text` when plain-text clients need something other than the JSON data. */
export function result(data: Record<string, unknown>, text?: string): ToolResult {
  return { ok: true, data, text };
}
