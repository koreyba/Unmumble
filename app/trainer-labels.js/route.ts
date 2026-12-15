import english from "@/locales/en.json";
import { interfaceLocale } from "@/lib/interface-locale";

export const dynamic = "force-dynamic";

// The trainer is static HTML, so send the selected labels before the parser
// reaches its controls. Only checked-in strings are serialized here.
export function GET(request: Request) {
  const { lang, catalog } = interfaceLocale(request.headers);
  const entries = catalog ? Object.entries(english).map(([id, original]) => [original, catalog[id] || original]) : [];
  return new Response("window.unmumbleTrainerLabels=" + JSON.stringify({ lang, entries }) + ";", {
    headers: {
      "Content-Type": "text/javascript; charset=utf-8",
      "Cache-Control": "private, no-store",
    },
  });
}
