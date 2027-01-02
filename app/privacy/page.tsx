import { pageMetadata } from "@/lib/social-preview";
import { ChromePrivacy } from "./chrome-privacy";
import { LegalDocument, SupportEmail } from "./legal-document";

const title = "Unmumble Privacy Policy";

export const metadata = pageMetadata({
  path: "/privacy",
  title,
  description: "How the Unmumble Android app, website and Chrome extension handle your data and how to delete it.",
});

export default function PrivacyPage() {
  return (
    <LegalDocument title={title} path="/privacy">
      <article lang="en">
        <p>
          This policy covers the Unmumble Android app, <a href="https://unmumble.online">unmumble.online</a>
          {" "}and the <a href="#chrome-extension">Chrome extension</a>. Unmumble operates these services.
          You can contact us at <SupportEmail />.
        </p>
        <p>
          You can start learning as a guest. Connecting an account lets you save vocabulary online,
          sync practice across devices and use AI Chat. We do not sell your personal data.
        </p>

        <h2 id="account">Accounts and practice</h2>
        <ul>
          <li>
            <strong>Guest use.</strong> Guest cards, review progress and preferences use local storage
            on your device. Features that fetch examples, play media or translate text still make
            network requests.
          </li>
          <li>
            <strong>Sign-in.</strong> When you sign in with Google, we receive an account identifier,
            email address and any supplied display and given names. We use them to create or find
            your account and keep different learners’ records separate. During the transition
            to direct Google sign-in, Cloudflare Access may still handle sign-in or ask you to
            confirm your previous profile. We keep the link to your existing progress. We use a
            session cookie on the website. On Android the system browser handles sign-in and the
            app receives its own session. We never receive your Google password.
          </li>
          <li>
            <strong>Saved learning activity.</strong> For signed-in learners, we store language and
            practice preferences, cards, translations, meanings, review events, progress, saved examples,
            captions, video IDs and playback positions. We use them to build your personal library,
            schedule reviews and resume playback. We use your time zone for date-based requests.
            Some preferences and playback information also remain on the device.
          </li>
          <li>
            <strong>Progress.</strong> We save your daily goal, earned stars, the days you listen,
            and which phrases and saved videos you play. Your practice streak uses these days,
            your card reviews and messages you send. We count words and phrases from your
            vocabulary in your recent chat messages. For achievements, we count each saved
            expression once per UTC day. We use daily hashes to avoid counting duplicates and
            combine older days into a total as you continue chatting. The total and earned stars
            stay on your account when you remove individual items or chats. Sent messages can
            carry a marker when they include dictated text. This does not store audio.
          </li>
          <li>
            <strong>Optional leaderboard.</strong> If you join, other participants can see a random
            alias, your weekly practice points and rank. If you share your name, they also see the
            first name from Settings. You can turn sharing off in Progress at any time.
            The score includes practice from the start
            of the current UTC week. Leave in Progress to remove your listing and discard the alias.
          </li>
          <li>
            <strong>Demo access.</strong> If you enter a demo code, we check it on our server and
            start a session in a shared test account. Other people with the code may see, change or
            delete anything you enter there. Use only sample data.
          </li>
        </ul>

        <h2 id="translation">Translation and selected text</h2>
        <p>
          When you choose “Translate with Unmumble” or share text with the Android app, Android
          gives the app that text. The popup does not monitor your clipboard. Before sending your
          first selection, the popup asks for permission. You can close it without sending the text.
          If you agree, the app
          sends the text to Unmumble, which forwards it to <a href="https://www.deepl.com/en/privacy">DeepL</a>
          {" "}with the translation language. A translation in the trainer may include subtitle context.
          Avoid sending passwords, private messages or confidential information.
        </p>
        <p>
          For signed-in users, the popup can send the term and proposed or edited translation to
          Unmumble to check for duplicates. Saving adds a card to your account. The browser
          extension has <a href="#chrome-extension">separate translation settings</a>.
        </p>
        <p>
          If you add a personal DeepL API key in Unmumble account settings, we store it encrypted
          on our server and use it to authenticate requests to DeepL. Remove it in Settings. You
          can also revoke the key directly with DeepL.
        </p>

        <h2 id="ai">AI Chat and connected assistants</h2>
        <p>
          On Android, AI Chat asks for permission before the first session on this device.
          When you ask the assistant a question, we send your messages, relevant conversation history,
          preferred name (if set), language preferences and learning context to <a href="https://openrouter.ai/privacy">OpenRouter</a>
          {" "}and the model provider it routes the request to. Context can include vocabulary, examples,
          practice history and results of actions the assistant takes.
          We request zero-retention routing for model requests. Provider handling of operational metadata
          can differ from handling of message content.
        </p>
        <p>
          We use your first name from Google when available so the tutor can address you by name.
          You can save a different name in Settings or clear the field to stop including a name
          with new requests. This leaves earlier messages and replies unchanged.
        </p>
        <p>
          English audio in AI chat is optional. We keep the passage, voice and speed in the
          chat. A voice and speed you explicitly save are also stored in your account for
          future chats and included in tutor requests. You can reset them in Settings.
          Voice samples and model files are downloaded from Unmumble when you request them.
          Your device generates the speech locally. Generated audio is never uploaded.
          We cache up to 50 MB on this device and remove clips after 30 days when you next
          use the app. Deleting a chat here removes its cached clips. Signing out here or
          switching accounts clears the audio cache. You can clear audio and remove the
          shared speech model separately in Settings.
        </p>
        <p>
          Voice input is optional. We ask for microphone access when you start dictating.
          Unmumble downloads and caches the language files in your browser or app, remembers
          your language choice and transcribes speech on your device.
          Audio stays on the device. You can cancel to discard the recording, stop to edit the
          text, or choose Stop and send to submit the final text together with your draft.
        </p>
        <p>
          For earlier recordings processed by Cloudflare, we retain the month, duration, rate
          and the counts and final character totals of messages sent with those clips.
          These usage records remain after you delete a chat and are removed with your account.
        </p>
        <p>
          We save chats, replies, practice context and records of assistant actions so you can resume
          a conversation and review changes. We also retain model, usage and error information to
          operate and troubleshoot the service. When you report an answer, we record the flagged reply’s
          identifier, category and time so we can review the content. Do not send sensitive information.
        </p>
        <p>
          If you connect a separate assistant through MCP, that provider can access and change
          vocabulary and practice data under the permissions you grant. An additional permission
          covers saved examples and captions. We store the authorization so the connection can work.
          Review the provider’s privacy policy before connecting. Disconnect in the provider’s settings
          or contact us for help.
        </p>

        <h2 id="media">Search, video and audio</h2>
        <p>
          On Android, the trainer asks for permission before loading third-party media.
          To find clips, the trainer sends search phrases and selected accent options to YouGlish.
          Tatoeba receives phrases and recording IDs to find or play audio examples. Requests
          can go directly from your device or through Unmumble. Search terms may also appear in
          page addresses and technical logs.
        </p>
        <p>
          Unmumble uses YouTube API Services. YouTube receives requests for videos, thumbnails
          and playback. Embedded content from YouGlish, YouTube and other media providers may
          include ads. Providers and their partners can receive IP addresses, device and browser
          information, identifiers and interactions, and may use cookies or similar storage for
          playback, security, measurement and advertising. Providers may infer a general location
          from an IP address.
        </p>
        <p>
          Read the <a href="https://policies.google.com/privacy">Google Privacy Policy</a> and
          {" "}<a href="https://www.youtube.com/t/terms">YouTube Terms of Service</a>.
          You can review or revoke connected app access in your
          {" "}<a href="https://security.google.com/settings/security/permissions">Google account settings</a>.
        </p>

        <h2 id="service">Hosting, updates and support</h2>
        <ul>
          <li>
            <strong>Hosting.</strong> We use <a href="https://www.cloudflare.com/privacypolicy/">Cloudflare</a>
            {" "}for hosting, access control, account storage and network security. Requests can include
            IP address, requested URL, timestamps and device or browser details. Cloudflare may
            derive an approximate location from the IP address. We use operational logs, abuse
            limits, errors and timing data to protect accounts and resolve problems.
          </li>
          <li>
            <strong>App updates.</strong> Android checks Unmumble for signed interface updates.
            When downloading an update, the app sends an installation identifier and plugin platform
            and version to our server. This lets the update service distinguish installations.
          </li>
          <li id="ios-waitlist">
            <strong>iOS waitlist.</strong> If you join, we store your email address, interface language
            and signup time separately from any account. We use the list to measure interest and send
            one email when the app is available on the App Store. To leave before launch,{" "}
            <a href="#contact">contact us</a> from the address you used.
          </li>
          <li>
            <strong>Website feedback.</strong> When you submit the web feedback form, we store the
            category, message, page path and query, browser information, time and delivery status.
            To investigate the issue, we may forward the report and any screenshot you attach to
            our support chat on <a href="https://telegram.org/privacy">Telegram</a>. Remove private
            details before submitting. If you email us, we use your address and message to respond.
          </li>
        </ul>

        <h2 id="security">Protection and retention</h2>
        <p>
          We use HTTPS for transfers to our servers. We store session token hashes on the server
          and protect Android session credentials with a key in Android Keystore. Our providers
          may process information in countries other than the one you live in.
        </p>
        <ul>
          <li>
            Account records remain while you keep your account. You can delete individual cards,
            saved videos and chats. Deleting a chat removes its associated reports. Cards you saved
            separately remain in your library until you delete them.
          </li>
          <li>
            App sessions expire after 30 days unless ended earlier. Signing out of Android ends
            the app session. A separate browser session may remain signed in.
          </li>
          <li>
            Guest records and local preferences remain until you remove them or clear local storage.
            Clear app data in Android settings or clear the website’s data in your browser.
          </li>
        </ul>

        <h2 id="deletion">Delete your account and data</h2>
        <p>
          Use the account deletion option in Settings or
          {" "}<a href="/delete-account">delete your account on the website</a> without installing the app.
          Sign in and confirm the account. This removes your profile and associated learning data,
          saved videos, chats, integration keys, sessions and assistant permissions from our active
          systems. Clearing app data or uninstalling alone leaves the online account intact.
        </p>
        <p>
          Deletion does not remotely erase local copies on other devices. Cloudflare’s
          {" "}<a href="https://developers.cloudflare.com/d1/platform/limits/">database recovery window</a>
          {" "}is 7 or 30 days depending on the plan. Technical logs expire separately.
          Website feedback is stored separately without
          an account ID. To locate a submission, contact us with the approximate date and subject.
          Independent providers may retain information they received according to their own policies.
        </p>
        <p>
          You can request access, correction or deletion by emailing <SupportEmail />.
          We may need to verify your identity. We publish changes to this policy here and update
          the revision date.
        </p>

        <ChromePrivacy />
      </article>
    </LegalDocument>
  );
}
