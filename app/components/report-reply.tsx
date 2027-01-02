"use client";

import { studyFetch } from "@/lib/learning-language";

import { useState } from "react";
import { useTranslate } from "./interface-language";
import { Button } from "./ui";

export function ReportReply({ chatId, messageId }: Readonly<{ chatId: string; messageId: string }>) {
  const t = useTranslate();
  const [state, setState] = useState<"idle" | "confirm" | "sending" | "sent" | "error">("idle");
  async function report() {
    setState("sending");
    try {
      const response = await studyFetch("/api/ai/reports", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId, messageId }),
      });
      setState(response.ok && (await response.json<{ ok?: boolean }>()).ok === true ? "sent" : "error");
    } catch { setState("error"); }
  }

  return <div className="reply-report">
    {state === "idle" && (
      <button type="button" className="reply-flag" onClick={() => setState("confirm")}>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true">
          <path d="M5 22V4c6-5 9 4 16 0v11c-7 4-10-5-16 0" />
        </svg>
        {t("report.title")}
      </button>
    )}
    {state === "sent" && <output>{t("report.sent")}</output>}
    {state !== "idle" && state !== "sent" && (
      <div>
        <p>{t("report.explain")}</p>
        {state === "error" && <p role="alert">{t("report.failed")}</p>}
        <Button size="sm" onClick={() => void report()} loading={state === "sending"} disabled={state === "sending"}>
          {t("report.send")}
        </Button>
        <Button size="sm" variant="ghost" disabled={state === "sending"} onClick={() => setState("idle")}>
          {t("chat.cancel")}
        </Button>
      </div>
    )}
  </div>;
}
