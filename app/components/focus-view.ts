export type ViewPageProps = {
  searchParams: Promise<{ view?: string }>;
};

/** Keep the opt-in design across internal links, including trainer URLs with a query. */
export function viewHref(path: string, focus?: boolean) {
  if (!focus || !path) return path;
  return `${path}${path.includes("?") ? "&" : "?"}view=focus`;
}

/** A deliberate Listen action, distinct from simply loading a shared trainer URL. */
export function listenHref(phrase: string) {
  return `/trainer?view=focus&phrase=${encodeURIComponent(phrase)}&play=1`;
}

export const startListeningHref = listenHref("you know what I mean");
