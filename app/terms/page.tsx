import { pageMetadata } from "@/lib/social-preview";
import { LegalDocument, SupportEmail } from "../privacy/legal-document";

const title = "Unmumble Terms of Use";

export const metadata = pageMetadata({
  path: "/terms",
  title,
  description: "Terms for learning English with the Unmumble Android app, website and Chrome extension.",
});

export default function TermsPage() {
  return (
    <LegalDocument title={title} path="/terms">
      <article lang="en">
        <p>
          These terms apply when you use the Unmumble Android app, website or Chrome extension.
          Unmumble provides tools to practise listening, translate text, save vocabulary and review
          what you learn. By using the service, you agree to these terms. The
          {" "}<a href="/privacy">Privacy Policy</a> explains how we handle your data.
        </p>

        <h2>Using Unmumble</h2>
        <p>
          You may use the service for language learning. Follow applicable law, respect copyright
          and privacy, and use only accounts, keys, content and services you have permission to use.
          If local law requires a parent or guardian’s consent, obtain it before using the service.
        </p>
        <p>
          Keep account access and any personal translation keys secure. If you suspect unauthorized
          access, revoke the affected connections and contact <SupportEmail />. Guest progress depends
          on your device’s local storage and may be lost if you clear that storage. Use only sample
          data in a shared demo account. Never enter private keys or personal information there.
        </p>

        <h2>Your content and the rights of others</h2>
        <p>
          You retain your rights in material you provide. You allow Unmumble and the providers
          described in the Privacy Policy to process it as needed to provide the features you choose,
          keep the service secure and respond to your requests. Only submit material you have the right
          to use and share. Keep private details out of translations, AI messages and screenshots.
        </p>
        <p>
          Unmumble and its licensors retain their rights in the software, branding and learning
          materials. Videos, captions, audio and examples belong to their respective rights holders.
          Access through the service does not give you permission to copy or redistribute them.
          Preserve attribution and follow the license shown for each Tatoeba recording.
        </p>

        <h2>Translations and AI</h2>
        <p>
          Machine translations, captions and generated answers may be incorrect, incomplete or
          inappropriate. Check important information before relying on it. Use the reporting option
          next to an AI reply to flag harmful or inaccurate material, or contact us.
        </p>
        <p>
          An assistant may use learning context and perform actions on your vocabulary or practice
          history. Check your instructions before sending them. The assistant can edit or delete
          cards immediately without another confirmation. When you connect an external
          assistant through MCP, check its identity and the permissions shown. Actions can include
          editing or deleting cards. Only grant access to assistants you trust.
        </p>

        <h2>Other services</h2>
        <p>
          By using Unmumble, you also agree to be bound by the
          {" "}<a href="https://www.youtube.com/t/terms">YouTube Terms of Service</a>.
          The <a href="https://policies.google.com/privacy">Google Privacy Policy</a> describes
          Google’s data practices. YouGlish, YouTube, Tatoeba, DeepL and other providers operate
          their own services. Their terms and limits may apply. Media availability, captions,
          advertising and playback depend on those providers.
        </p>
        <p>
          If you supply a personal API key, your use may count toward your provider’s quota or
          incur charges under your agreement with that provider.
        </p>

        <h2>Safe use</h2>
        <p>
          Do not use the service to harm or exploit others, generate illegal or abusive material,
          impersonate anyone, or violate another person’s rights. Do not access other people’s data
          without permission, bypass access controls or usage limits, or interfere with the service.
          We may restrict access where needed to prevent abuse, protect users or comply with law.
        </p>

        <h2>Changes and leaving the service</h2>
        <p>
          Features may change or become temporarily unavailable. The app can receive signed updates
          to its interface. We publish revised terms here with an updated date. You can stop using
          Unmumble at any time and <a href="/delete-account">delete your account</a>. Save anything
          you want to keep first. These terms do not limit any mandatory consumer rights or remedies
          that apply where you live.
        </p>
      </article>
    </LegalDocument>
  );
}
