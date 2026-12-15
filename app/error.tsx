"use client";

import { useEffect } from "react";

// A failed module import is cached for the lifetime of the document. Retrying
// the component in the same document would hit the same rejected import.
function retryModuleLoad(error: Error) {
  if (error?.name !== "TypeError") return;
  if (!/Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed/i.test(error.message)) return;
  // The marker survives reload, but a new navigation gets a fresh entry.
  try {
    if (history.state?.unmumbleRetried) return;
    history.replaceState({ ...history.state, unmumbleRetried: true }, "");
  } catch {
    // When the guard cannot persist, only allow a manual retry.
    return;
  }
  location.reload();
}

// The recovery UI must also work if the language controller never loaded.
function bindCopy(root: HTMLElement | null) {
  const { unmumbleLanguage } = window as Window & {
    unmumbleLanguage?: { bindStatic: (node: HTMLElement) => () => void };
  };
  if (root) return unmumbleLanguage?.bindStatic(root);
}

export default function PageError({ error }: Readonly<{ error: Error }>) {
  useEffect(() => retryModuleLoad(error), [error]);

  return (
    <main ref={bindCopy} className="page-shell page-shell--narrow recovery-page">
      <header className="page-header">
        <h1>Unmumble</h1>
        <p data-i18n role="alert">Could not load this page.</p>
      </header>
      <div className="page-actions">
        <button data-i18n className="ui-button ui-button--primary" type="button" onClick={() => location.reload()}>
          Retry
        </button>
        <a data-i18n className="ui-button" href="/library">Return to Library</a>
      </div>
    </main>
  );
}
