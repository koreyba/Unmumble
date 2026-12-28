"use client";

import { useEffect, useState } from "react";
import { useTranslate } from "@/app/components/interface-language";
import { SiteNavigation } from "@/app/components/site-navigation";
import { SignedInSiteAccount } from "@/app/components/signed-in-site-account";
import { planName } from "@/app/components/subscription-panel";
import { Button, ChevronRightIcon, Notice, SearchField, SearchIcon, Spinner } from "@/app/components/ui";
import type { Directory } from "@/lib/subscriptions/directory";
import { AccountView, costAmount, Identity, requestAdmin } from "./account";

function selectedId() {
  const match = /^#user=(.+)$/.exec(location.hash);
  try { return match ? decodeURIComponent(match[1]) : ""; } catch { return ""; }
}

function UserDirectory({ query, search, page, paginate }: Readonly<{
  query: string; search: (value: string) => void; page: number; paginate: (value: number) => void;
}>) {
  const t = useTranslate();
  const [results, setResults] = useState<Directory>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const data = await requestAdmin<Directory>({ action: "list", query, page }, controller.signal);
        if (!controller.signal.aborted) {
          const lastPage = Math.max(0, Math.ceil(data.total / data.pageSize) - 1);
          if (page > lastPage) {
            paginate(lastPage);
            return;
          }
          setResults(data);
          setFailed(false);
        }
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
    }, query ? 180 : 0);
    const refresh = () => setAttempt(value => value + 1);
    window.addEventListener("focus", refresh);
    return () => {
      controller.abort();
      clearTimeout(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [query, page, attempt, paginate]);

  return <>
    <header className="page-header directory-header">
      <h1>{t("billing.users")} <span aria-live="polite">{results?.total}</span></h1>
      <SearchField icon={<SearchIcon />} aria-label={t("billing.search")} placeholder={t("billing.search")}
        value={query} maxLength={254} onChange={event => search(event.target.value)} />
    </header>
    {failed && <Notice tone="danger" action={<Button onClick={() => setAttempt(attempt + 1)}>{t("repeat.retry")}</Button>}>{t("billing.error")}</Notice>}
    {!failed && !results && <Spinner />}
    {!failed && results?.total === 0 && <p className="access-note">{t("billing.empty")}</p>}
    {!failed && results && results.total > 0 && <>
        <div className="directory-line directory-labels">
          <span>{t("settings.account")}</span><span>{t("billing.title")}</span>
          <span className="directory-cost-label">{t("billing.aiMonth")}</span><span className="member-date">{t("billing.joined")}</span>
        </div>
        {results.users.map(user => <a key={user.id} className="directory-line member" href={"#user=" + encodeURIComponent(user.id)}>
          <Identity profile={user} />
          <span className="member-plan">
            <strong data-plan={user.plan}>{planName(user.plan)}</strong>
            {user.source !== "free" && <small>{t("billing.source." + user.source)}</small>}
          </span>
          <span className="member-cost">
            <small>{t("billing.aiMonth")}</small>
            {costAmount(user.aiMonth)}
            {user.aiMonth.reported < user.aiMonth.attempts && <small className="cost-partial">{t("billing.partialCost")}</small>}
          </span>
          <span className="member-date">{new Date(user.createdAt).toLocaleDateString(undefined, { dateStyle: "medium" })}</span>
          <ChevronRightIcon />
        </a>)}
        {results.total > results.pageSize && <div className="directory-pages">
          <Button size="sm" disabled={page === 0} onClick={() => paginate(page - 1)}>{t("trainer.previous")}</Button>
          <span>{page + 1} / {Math.ceil(results.total / results.pageSize)}</span>
          <Button size="sm" disabled={(page + 1) * results.pageSize >= results.total} onClick={() => paginate(page + 1)}>{t("trainer.next")}</Button>
        </div>}
      </>}
  </>;
}

export default function AccessAdmin() {
  const t = useTranslate();
  const [id, setId] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  useEffect(() => {
    function navigate() {
      setId(selectedId());
      window.scrollTo({ top: 0 });
    }
    navigate();
    window.addEventListener("hashchange", navigate);
    return () => window.removeEventListener("hashchange", navigate);
  }, []);
  return <>
    <SiteNavigation active="settings" focus account={<SignedInSiteAccount />} />
    <main className="page-shell access-admin">
      {id ? <>
        <a className="access-link access-back" href="#users"><ChevronRightIcon />{t("billing.users")}</a>
        <AccountView key={id} id={id} />
      </> : <UserDirectory query={query} search={value => { setQuery(value); setPage(0); }} page={page} paginate={setPage} />}
    </main>
  </>;
}
