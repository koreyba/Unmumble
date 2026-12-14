export type ViewPageProps = {
  searchParams: Promise<{ view?: string }>;
};

/** Keep the opt-in design across internal links, including trainer URLs with a query. */
export function viewHref(path: string, focus?: boolean) {
  if (!focus || !path) return path;
  return `${path}${path.includes("?") ? "&" : "?"}view=focus`;
}
