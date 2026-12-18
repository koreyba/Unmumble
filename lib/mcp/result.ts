export function fail(text: string) {
  return { isError: true, content: [{ type: "text" as const, text }] };
}

export function result(data: Record<string, unknown>) {
  return { structuredContent: data, content: [{ type: "text" as const, text: JSON.stringify(data) }] };
}
