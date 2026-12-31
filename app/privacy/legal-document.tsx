import type { ReactNode } from "react";
import "./legal-document.css";

const sections = [
  ["/privacy", "Privacy policy"],
  ["/terms", "Terms of use"],
  ["/delete-account", "Delete account"],
] as const;

export function SupportEmail() {
  return <a lang="en" href="mailto:koreybadenis@gmail.com">koreybadenis@gmail.com</a>;
}

export function LegalDocument({ title, path, children }: Readonly<{
  title: string;
  path: "/terms" | "/privacy";
  children: ReactNode;
}>) {
  return (
    <main className="privacy-policy legal-document" lang="en">
      <header className="site-navigation" data-focus>
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- The guest Worker serves / but rejects the /.rsc prefetch. */}
        <a aria-label="Unmumble" className="site-brand" href="/">
          <span aria-hidden="true" className="site-brand-logo" />
        </a>
      </header>

      <h1>{title}</h1>
      <p className="privacy-updated">Last updated {path === "/privacy"
        ? <time dateTime="2026-12-31">31 December 2026</time>
        : <time dateTime="2026-12-27">27 December 2026</time>}</p>
      <nav className="legal-links" aria-label="Policies and account">
        {sections.map(([url, label]) => url !== path && <a key={url} href={url}>{label}</a>)}
      </nav>
      {children}
      <h2 id="contact">Contact Unmumble</h2>
      <p>For questions, complaints or requests about your data, email <SupportEmail />.</p>
    </main>
  );
}
