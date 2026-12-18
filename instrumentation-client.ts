import { watchHomeStartup } from "./lib/page-recovery";

// With a warm module cache vinext can start before the first inline RSC
// chunk arrives. Use the incoming stream instead of fetching a second /.rsc.
const page = window as Window & { __VINEXT_RSC_NAV__?: unknown; __VINEXT_RSC_CHUNKS__?: string[] };
if (page.__VINEXT_RSC_NAV__ && location.pathname === "/") {
  page.__VINEXT_RSC_CHUNKS__ ??= [];
  watchHomeStartup();
}
