"use client";

import { useState, useSyncExternalStore, type FormEvent } from "react";
import { useTranslate } from "./interface-language";
import { ArrowUpRightIcon, BottomSheet, Button, ChevronRightIcon, CloseIcon, Field, IconButton, TextInput } from "./ui";

function WaitlistForm({ close }: Readonly<{ close: () => void }>) {
  const t = useTranslate();
  const [state, setState] = useState<"ready" | "saving" | "saved" | "invalid" | "limited" | "failed">("ready");
  const saving = state === "saving";
  const error = state === "invalid" || state === "limited" || state === "failed" ? t("waitlist." + state) : null;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const email = new FormData(event.currentTarget).get("email");
    setState("saving");
    try {
      const response = await fetch("/api/ios-waitlist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
        redirect: "error",
        signal: AbortSignal.timeout(15_000),
      });
      if (response.status === 204) setState("saved");
      else if (response.status === 400) setState("invalid");
      else if (response.status === 429) setState("limited");
      else setState("failed");
    } catch {
      setState("failed");
    }
  }

  if (state === "saved") {
    return (
      <>
        <p role="status">{t("waitlist.saved")}</p>
        <Button autoFocus onClick={close} block>{t("common.close")}</Button>
      </>
    );
  }

  return (
    <form className="ios-waitlist" method="post" onSubmit={submit}>
      <IconButton className="ios-waitlist-close" label={t("common.close")} variant="ghost" onClick={close}>
        <CloseIcon />
      </IconButton>
      <p>{t("waitlist.notice")}</p>
      <Field label={t("waitlist.email")} htmlFor="waitlist-email" error={error}>
        <TextInput id="waitlist-email" name="email" type="email" autoComplete="email" required maxLength={254}
          invalid={state === "invalid"} readOnly={saving} onChange={() => { if (error) setState("ready"); }} />
      </Field>
      <Button type="submit" variant="primary" size="lg" loading={saving} block>{t("waitlist.notify")}</Button>
      <a href="/privacy#ios-waitlist" target="_blank" rel="noopener noreferrer">{t("legal.privacy")}</a>
    </form>
  );
}

const subscribe = () => () => {};

export function HomeApps() {
  const t = useTranslate();
  const ready = useSyncExternalStore(subscribe, () => true, () => false);
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return (
    <div className="home-apps">
      <a href="/beta">
        <strong>{t("home.androidSoon")}</strong>
        <span>{t("home.joinBeta")} <ArrowUpRightIcon size={16} /></span>
      </a>
      <button type="button" aria-haspopup="dialog" disabled={!ready} onClick={() => setOpen(true)}>
        <strong>{t("waitlist.title")}</strong>
        <span>{t("waitlist.join")} <ChevronRightIcon size={16} /></span>
      </button>
      <BottomSheet open={open} onClose={close} title={t("waitlist.title")}>
        <WaitlistForm close={close} />
      </BottomSheet>
    </div>
  );
}
