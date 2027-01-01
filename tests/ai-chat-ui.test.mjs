import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { readGlobalStyles } from "./helpers/styles.mjs";

const chatComponentUrls = [
  new URL("../app/components/ai-practice-chat.tsx", import.meta.url),
  new URL("../app/components/ai-chat-composer.tsx", import.meta.url),
  new URL("../app/components/ai-chat-conversation.tsx", import.meta.url),
  new URL("../app/components/ai-chat-workspace.tsx", import.meta.url),
  new URL("../app/components/use-ai-chat-turn-controller.ts", import.meta.url),
  new URL("../app/components/ai-chat/use-chat-navigation.ts", import.meta.url),
  new URL("../app/components/ai-chat/use-chat-actions.ts", import.meta.url),
  new URL("../app/components/ai-chat/chat-list.tsx", import.meta.url),
  new URL("../app/components/ai-chat/use-turn-recovery.ts", import.meta.url),
  new URL("../app/components/ai-chat/use-turn-state.ts", import.meta.url),
  new URL("../app/components/ai-chat/use-turn-transport.ts", import.meta.url),
  new URL("../app/components/ai-chat/use-chat-scroll.ts", import.meta.url),
  new URL("../app/components/ai-chat/use-chat-selection.ts", import.meta.url),
  new URL("../app/components/ai-chat/use-composer-editor.ts", import.meta.url),
  new URL("../app/components/ai-chat/use-composer-size.ts", import.meta.url),
  new URL("../app/components/ai-chat/use-composer-voice.tsx", import.meta.url),
  new URL("../lib/ai-chat/client-http.ts", import.meta.url),
];
const selectionActionsUrl = new URL("../app/components/ai-chat-selection-actions.tsx", import.meta.url);
const phraseWorkspaceUrl = new URL("../app/components/phrase-workspace.tsx", import.meta.url);

async function readChatSource() {
  return (await Promise.all(chatComponentUrls.map((url) => readFile(url, "utf8")))).join("\n");
}

test("signed-in chat uses AI SDK useChat with the compact canonical transport", async () => {
  const source = await readChatSource();
  assert.match(source, /useChat<AiChatUiMessage>/);
  assert.match(source, /new DefaultChatTransport/);
  assert.match(source, /prepareSendMessagesRequest: async \(options\) => prepareAiChatMessageRequest\(options, getBrowserTimeZone\(\), await audioAvailable\(\)\)/);
  assert.match(source, /\/api\/ai\/chats\/\$\{chat\.id\}\/messages/);
  assert.match(source, /sendMessage\(/);
  assert.match(source, /Retry/);
  assert.match(source, /provider_rate_limited/);
  assert.match(source, /turn_in_progress/);
  assert.doesNotMatch(source, /dangerouslySetInnerHTML/);
});

test("retryable terminal failures explain exact safe causes and stopped responses", async () => {
  const source = await readChatSource();

  assert.match(
    source,
    /case "response_incomplete":\s*return responseIncompleteMessage\(terminal\);/,
  );
  assert.match(
    source,
    /case "generation_cancelled":\s*return "You stopped this response\. Some changes may already be saved\. Press Retry\.";/,
  );
  assert.match(
    source,
    /case "generation_interrupted":\s*return "The live connection was interrupted before the response was saved\. Some changes may already be saved\. Press Retry\.";/,
  );
  assert.match(
    source,
    /case "tool_timeout":\s*return "The chat action timed out\. Some changes may already be saved\. Press Retry\.";/,
  );
  assert.match(
    source,
    /case "tool_failed":\s*return "The chat action failed\. Some changes may already be saved\. Press Retry\.";/,
  );
  assert.match(
    source,
    /case "tool_budget_exceeded":\s*return "This request needed more vocabulary lookups than one response can safely run\. Nothing was changed\. Split it into smaller requests\.";/,
  );
  assert.match(source, /case "length":\s*return "The model reached its response limit before finishing\. Some changes may already be saved\. Press Retry, or check your cards before you send a shorter request\.";/);
  assert.match(source, /case "content-filter":\s*return "The provider stopped this response because of its safety filter\. Some changes may already be saved\. Check your cards before you rephrase the request\.";/);
  assert.match(source, /case "tool-calls":\s*return "The model stopped before it finished the requested vocabulary action\. Some changes may already be saved\. Press Retry\.";/);
});

test("only explicit Stop cancels the server turn while transport errors reconcile quietly", async () => {
  const source = await readChatSource();

  assert.match(
    source,
    /const activeClientMessageId = useRef<string \| null>\(canonicalPendingClientMessageId\)/,
  );
  assert.match(source, /const cancelPendingTurn = useCallback\(\(\) =>/);
  assert.match(
    source,
    /\/api\/ai\/chats\/\$\{encodeURIComponent\(chat\.id\)\}\/messages\/\$\{encodeURIComponent\(clientMessageId\)\}\/cancel/,
  );
  assert.match(source, /body: JSON\.stringify\(\{\}\)/);
  assert.match(source, /function stopPendingTurn\(\)/);
  assert.match(source, /stop\(\);\s*void cancelPendingTurn\(\);/s);
  const onError = source.match(/onError: \(reason\) => \{([\s\S]*?)\n    \},/)?.[1] || "";
  assert.match(onError, /const denial = messageDenial\(reason\)/);
  assert.match(onError, /if \(!denial\) return void recoverPendingTurn\(\)/);
  assert.doesNotMatch(onError, /cancelPendingTurn\(/);
  assert.match(source, /shouldRecoverAiChatFinishedStream\(\{/);
  assert.match(source, /shouldSettleAiChatStreamFromCanonical\(\{/);
  assert.match(source, /setLocallyTerminalClientMessageId\(clientMessageId\);\s*updateActiveClientMessageId\(null\);\s*clearError\(\);\s*stop\(\);/s);
  assert.match(source, /recoverAiChatCanonicalTurn\(\{/);
  assert.match(source, /recoveryWindowMs:\s*AI_CHAT_CANONICAL_RECOVERY_WINDOW_MS/);
  assert.doesNotMatch(source, /response is still running/);
  assert.match(source, /refresh\(signal, \{ quiet: true, detailOnly: true \}\)/);
  assert.match(source, /options\?\.detailOnly\s*\?\s*Promise\.resolve\(null\)/);
  assert.match(source, /withAiChatCancelDeadline\(async \(signal\) =>/);
  assert.match(source, /recoverAiChatCanonicalTurn\(\{[\s\S]*?signal:\s*recoveryController\.signal,/);
  assert.match(source, /onStop=\{stopPendingTurn\}/);
  assert.match(source, /onClick=\{onStop\}/);
});

test("each interactive message owns its selection context without a raw-Markdown override", async () => {
  const source = await readFile(
    new URL("../app/components/ai-chat-conversation.tsx", import.meta.url),
    "utf8",
  );

  assert.doesNotMatch(source, /selectionchange/);
  assert.doesNotMatch(source, /messageTexts/);
  assert.doesNotMatch(source, /interactiveEnglishContext/);
  assert.match(source, /onPhraseSelect=\{\(phrase, context, details\) => chooseText\(/);
});

test("jumping to the latest message respects reduced-motion preferences", async () => {
  const source = await readFile(
    new URL("../app/components/ai-chat/use-chat-scroll.ts", import.meta.url),
    "utf8",
  );

  assert.match(source, /prefers-reduced-motion: reduce/);
  assert.match(source, /scrollToLatest\(reduceMotion \? "auto" : "smooth"\)/);
  assert.match(source, /log\.scrollTo\(\{ top: log\.scrollHeight, behavior \}\)/);
});

test("stopping blocks a second send and rejected outbound text remains recoverable", async () => {
  const [source, styles] = await Promise.all([
    readChatSource(),
    readGlobalStyles(),
  ]);

  assert.match(source, /const \[cancelling, setCancelling\] = useState\(false\)/);
  assert.match(source, /isAiChatTurnBlocked\(\{/);
  assert.match(source, /cancelling,/);
  assert.match(source, /label=\{cancelling \? t\("chat\.stoppingResponse"\) : t\("chat\.stop"\)\}/);
  assert.match(source, /disabled=\{cancelling\}/);
  assert.match(source, /reconcileAiChatOutboundTurn\(\{/);
  assert.match(source, /preserveUnverifiedAiChatOutboundTurn\(\{/);
  assert.match(source, /chat\.retryMessage/);
  assert.match(source, /Promise<AiChatClientDetail \| null>/);
  assert.match(styles, /\.ai-chat-outbound-recovery \{[^}]*display:\s*flex;/s);
  assert.match(styles, /\.ai-chat-outbound-recovery button \{[^}]*min-height:\s*44px;/s);
  assert.match(styles, /@media \(max-width: 760px\) \{[\s\S]*?\.ai-chat-outbound-recovery \{[^}]*flex-direction:\s*column;/s);
});

test("chat UI exposes separate list/dialog panes and contextual selection actions", async () => {
  const source = await readChatSource();
  assert.match(source, /<nav[^>]+aria-label=\{t\("chat\.list"\)\}/s);
  assert.match(source, /id="ai-chat-sidebar"/);
  assert.match(source, /aria-controls="ai-chat-sidebar"/);
  assert.match(source, /aria-expanded=\{sidebarOpen\}/);
  assert.match(source, />\{t\("chat\.new"\)\}<\/Button>/);
  assert.match(source, /role="log"/);
  assert.match(source, /aria-relevant="additions text"/);
  assert.match(source, /className="ai-chat-composer"/);
  assert.match(source, /InteractiveEnglishText/);
  assert.match(source, /onWordActivate=/);
  assert.match(source, /ChatSelectionActions/);
  assert.doesNotMatch(source, /ai-chat-target-panel/);
  assert.doesNotMatch(source, /ai-chat-target-adders/);
  assert.doesNotMatch(source, /ai-chat-suggestions/);
  assert.doesNotMatch(source, /Add saved target|Add word or phrase|Meaning scope|Request ideas/);
});

test("chat selection actions reuse DeepL and vocabulary APIs without a new provider path", async () => {
  const source = await readFile(selectionActionsUrl, "utf8");
  assert.match(source, /role="toolbar"/);
  assert.match(source, /renderSelectionToolbar\(toolbar\.current/);
  assert.match(source, /listenHref\(text\)/);
  assert.match(source, /Selected phrase/);
  assert.match(source, /"Word"/);
  assert.match(source, /"\/api\/translate"/);
  assert.match(source, /"\/api\/phrases"/);
  assert.doesNotMatch(source, /\/api\/ai\/translate/);
});

test("new chat and send stay primary while selected text uses the trainer toolbar", async () => {
  const [chatSource, selectionSource, composerSource] = await Promise.all([
    readChatSource(),
    readFile(selectionActionsUrl, "utf8"),
    readFile(new URL("../app/components/ai-chat-composer.tsx", import.meta.url), "utf8"),
  ]);

  assert.match(chatSource, /<Button[^>]*className="ai-chat-new"[\s\S]*?variant="primary"[\s\S]*?>\{t\("chat\.new"\)\}<\/Button>/);
  assert.match(chatSource, /<Button[\s\S]*?size="lg"[\s\S]*?variant="primary"[\s\S]*?>\{t\("chat\.new"\)\}<\/Button>/);
  assert.match(selectionSource, /from "@\/public\/selection-toolbar\.js"/);
  assert.doesNotMatch(selectionSource, /<Button\b|<IconButton\b/);
  assert.match(composerSource, /<IconButton[\s\S]*?className="ai-chat-send"[\s\S]*?variant="primary"/);
  assert.match(composerSource, /<IconButton[\s\S]*?className="ai-chat-stop"[\s\S]*?variant="danger"/);
  assert.doesNotMatch(chatSource + selectionSource, /ai-chat-primary-action/);
});

test("chat styles provide responsive drawer, selection sheet, and comfortable targets", async () => {
  const source = await readGlobalStyles();
  assert.doesNotMatch(source, /\.ai-chat-target(?:-|\s|,)/);
  assert.doesNotMatch(source, /\.ai-chat-suggestions(?:\s|\{|,)/);
  assert.match(source, /\.ai-chat-sidebar-overlay/);
  assert.match(source, /\.ai-chat-selection-actions/);
  assert.match(source, /\[data-interactive-english-word\]/);
  assert.match(source, /text-decoration-style:\s*dotted/);
  assert.match(source, /min-height:\s*44px/);
  assert.match(source, /env\(safe-area-inset-bottom\)/);
});

test("assistant messages opt into safe Markdown while user messages stay literal", async () => {
  const [source, styles] = await Promise.all([
    readChatSource(),
    readGlobalStyles(),
  ]);

  assert.match(source, /markdown=\{message\.role === "assistant"\}/);
  assert.match(styles, /\.ai-chat-message-text \.interactive-english-text > :first-child \{ margin-top:\s*0; \}/);
  assert.match(styles, /\.ai-chat-message-text (?:ul|ol),/);
  assert.match(styles, /\.ai-chat-message-text code \{/);
  assert.match(styles, /\.ai-chat-message-text a \{/);
});

test("signed-out chat content starts below the navigation without stretching empty grid space", async () => {
  const source = await readGlobalStyles();

  assert.match(source, /\.ai-chat-shell \{[^}]*align-content:\s*start;/s);
});

test("chat list never scrolls sideways and the phone status is a subtitle under the title", async () => {
  const [source, conversationSource] = await Promise.all([
    readGlobalStyles(),
    readFile(new URL("../app/components/ai-chat-conversation.tsx", import.meta.url), "utf8"),
  ]);

  assert.match(source, /\.ai-chat-list \{[^}]*min-width:\s*0;[^}]*overflow-x:\s*hidden;[^}]*overflow-y:\s*auto;/s);
  assert.doesNotMatch(source, /\.ai-chat-list-item:hover \{[^}]*transform:/s);
  // The badge becomes a plain subtitle line in the header grid on phones.
  assert.match(source, /@media \(max-width: 760px\) \{[\s\S]*?\.ai-chat-conversation-header \{[^}]*grid-template-areas:\s*"chats title" "chats status";/s);
  assert.match(source, /@media \(max-width: 760px\) \{[\s\S]*?\.ai-chat-generation-status \{[^}]*grid-area:\s*status;[^}]*border:\s*0;[^}]*background:\s*transparent;/s);
  assert.doesNotMatch(source, /\.ai-chat-generation-status \{[^}]*border-radius:\s*50%;/s);
  // One live status element carries the same words on every screen size.
  assert.match(conversationSource, /className=\{`ai-chat-generation-status \$\{turnBusy \? "busy" : ""\}`\}/);
  assert.match(conversationSource, /role="status"/);
  for (const label of ["Stopping…", "Thinking…", "Responding…", "Waiting…", "Ready"]) {
    assert.match(conversationSource, new RegExp(`"${label}"`, "u"));
  }
});

test("chat feedback and transient surfaces expose truthful, interruptible states", async () => {
  const [chatSource, selectionSource, styles] = await Promise.all([
    readChatSource(),
    readFile(selectionActionsUrl, "utf8"),
    readGlobalStyles(),
  ]);

  assert.match(selectionSource, /const \[saveError, setSaveError\] = useState\(""\)/);
  assert.match(selectionSource, /saveError && <p className="ai-chat-selection-error" role="alert">/);
  assert.match(chatSource, /disabled=\{dictating \|\| !draft\.trim\(\) \|\| turnBusy \|\| !generationConfigured\}/);
  assert.match(chatSource, /function closeSidebarOnEscape\(event: KeyboardEvent\)/);
  assert.match(chatSource, /event\.key !== "Escape"/);
  assert.match(chatSource, /setSidebarOpen\(false\)/);
  assert.match(styles, /@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?\.ai-chat-message-enter,[\s\S]*?animation:\s*none;/s);
  assert.match(styles, /@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?\.ai-chat-typing i \{ animation:\s*none;/s);
});

test("chat switching is last-request-wins and refresh does not remount away drafts", async () => {
  const source = await readChatSource();
  assert.match(source, /openRequestId/);
  assert.match(source, /key=\{chat\.id\}/);
  assert.doesNotMatch(source, /key=\{`\$\{chat\.id\}:\$\{chat\.updatedAt\}`\}/);
  assert.match(source, /drafts/);
  assert.match(source, /window\.history\.(?:pushState|replaceState)/);
  assert.match(source, /isComposing/);
  assert.match(source, /shiftKey/);
});

test("a terminal stream stays visible until canonical history actually changes", async () => {
  const source = await readChatSource();

  assert.match(source, /observeCanonicalMessages\(\s*observedCanonicalMessages\.current,\s*canonicalMessages,\s*busy,/s);
  assert.match(source, /observedCanonicalMessages\.current = sync\.observed/);
  assert.match(source, /if \(sync\.apply\) setMessages\(canonicalMessages\)/);
  assert.doesNotMatch(source, /if \(!busy\) setMessages\(canonicalMessages\)/);
});

test("compact composer hides its scrollbar and expands into a full-screen editor", async () => {
  const [source, styles] = await Promise.all([
    readChatSource(),
    readGlobalStyles(),
  ]);

  assert.match(source, /label=\{t\("chat\.expand"\)\}/);
  assert.match(source, /label=\{t\("chat\.closeExpanded"\)\}/);
  assert.match(source, /aria-modal="true"/);
  assert.match(source, /role="dialog"/);
  assert.match(source, /chat\.compose/);
  assert.match(source, /event\.key === "Escape"/);
  assert.match(source, /useLayoutEffect/);
  assert.match(source, /readComposerSelection\(compactComposer\.current\)/);
  assert.match(source, /restoreComposerSelection\(expandedComposer\.current/);
  assert.match(source, /readComposerSelection\(expandedComposer\.current\)/);
  assert.match(source, /restoreComposerSelection\(compactComposer\.current/);
  assert.match(styles, /\.ai-chat-composer textarea \{[^}]*resize:\s*none;[^}]*overflow-y:\s*auto;[^}]*scrollbar-width:\s*none;/s);
  assert.match(styles, /\.ai-chat-composer:focus-within \{[^}]*border-color:[^}]*box-shadow:/s);
  assert.doesNotMatch(styles, /\.ai-chat-workspace textarea:focus-visible/);
  assert.match(styles, /\.ai-chat-composer-dialog \{/);
  assert.match(styles, /\.ai-chat-composer-dialog-editor textarea \{/);
});

test("chat entry points do not preselect hidden practice targets", async () => {
  const [chatSource, phraseSource] = await Promise.all([
    readChatSource(),
    readFile(phraseWorkspaceUrl, "utf8"),
  ]);
  assert.doesNotMatch(chatSource, /URLSearchParams|phraseId|AiChatTargetRequest/);
  assert.doesNotMatch(phraseSource, /Practice with AI|openAiPractice|\/chat\?/);
});

test("chat controls come from the shared UI kit; only the drawer scrim and list rows stay native", async () => {
  const [chatSource, selectionSource] = await Promise.all([
    readChatSource(),
    readFile(selectionActionsUrl, "utf8"),
  ]);
  const uiSource = [chatSource, selectionSource].join("\n");

  assert.match(uiSource, /from "@\/app\/components\/ui"/);
  assert.doesNotMatch(uiSource, /landing-button/);
  assert.match(chatSource, /<Notice/);
  assert.match(chatSource, /<EmptyState/);
  assert.match(chatSource, /<ListSkeleton/);
  assert.match(chatSource, /<Skeleton/);
  // ai-chat-workspace.tsx: the scrim behind the drawer and one row per chat.
  assert.equal((uiSource.match(/<button\b/g) || []).length, 2);
});

test("only messages added after a chat opens animate in, and every animation honours reduced motion", async () => {
  const [conversationSource, styles] = await Promise.all([
    readFile(new URL("../app/components/ai-chat-conversation.tsx", import.meta.url), "utf8"),
    readGlobalStyles(),
  ]);

  assert.match(conversationSource, /\[openingMessageIds\] = useState\(\(\) => new Set\(messages\.map/);
  assert.match(conversationSource, /openingMessageIds\.has\(message\.id\)/);
  assert.match(styles, /\.ai-chat-message-enter \{ animation: ai-chat-rise/);
  assert.match(styles, /@keyframes ai-chat-typing/);
  assert.match(styles, /@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?\.ai-chat-typing i \{ animation:\s*none;/);
  assert.match(styles, /@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?\.ai-chat-generation-status\.busy::before \{ animation:\s*none;/);
});

test("the fixed Feedback button is parked beside the composer instead of covering the send control", async () => {
  const styles = await readGlobalStyles();

  assert.match(styles, /body:has\(\.ai-chat-workspace\) \.feedback-trigger \{[^}]*width:\s*46px;/s);
  assert.match(styles, /@media \(max-width: 760px\) \{[\s\S]*?\.ai-chat-composer-region \{[^}]*padding:\s*10px 66px 10px 10px;/s);
  assert.match(styles, /\.ai-chat-composer-region:focus-within \{ padding-right:\s*10px; \}/);
  // The widget hides itself while a reply streams; the composer no longer needs that.
  assert.match(styles, /body:has\(\.ai-chat-workspace\) \.feedback-trigger \{[^}]*opacity:\s*1;[^}]*pointer-events:\s*auto;/s);
});

test("a failed reply is reported once, on the message, with its own Retry", async () => {
  const [composerSource, conversationSource] = await Promise.all([
    readFile(new URL("../app/components/ai-chat-composer.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/components/ai-chat-conversation.tsx", import.meta.url), "utf8"),
  ]);

  assert.doesNotMatch(composerSource, /Retry it below|showRetryFailure/);
  assert.doesNotMatch(conversationSource, /showRetryFailure/);
  assert.match(conversationSource, /className="ai-chat-message-failure"/);
  assert.match(conversationSource, />\{t\("chat\.retry"\)\}<\/Button>/);
});

test("the expanded editor names the platform's send shortcut and sends with it", async () => {
  const source = await readChatSource();

  assert.match(source, /function sendShortcutLabel\(\)/);
  assert.match(source, /"⌘\+Enter" : "Ctrl\+Enter"/);
  assert.match(source, /<span>\{sendShortcut\} \{t\("chat\.sendHint"\)\}<\/span>/);
  assert.match(source, /aria-keyshortcuts="Control\+Enter Meta\+Enter"/);
  assert.match(source, /\(!event\.metaKey && !event\.ctrlKey\)/);
  // The compact composer keeps its own Enter / Shift+Enter hint.
  assert.match(source, /chat\.keyboardHint/);
});

test("chat rows show a preview and open rename and delete in the shared bottom sheet", async () => {
  const [workspaceSource, actionsSource, styles] = await Promise.all([
    readChatSource(),
    readFile(new URL("../app/components/ai-chat-list-actions.tsx", import.meta.url), "utf8"),
    readGlobalStyles(),
  ]);

  assert.match(workspaceSource, /className="ai-chat-list-preview"/);
  assert.match(workspaceSource, /label=\{t\("chat\.actionsFor", \{ title: item\.title \}\)\}/);
  assert.match(workspaceSource, /method: "PATCH", body: JSON\.stringify\(\{ title \}\)/);
  assert.match(workspaceSource, /\{ method: "DELETE" \}/);
  assert.match(workspaceSource, /await openChat\(next\.id, "replace"\)/);
  assert.match(workspaceSource, /updateChatUrl\("", "replace"\)/);
  assert.doesNotMatch(workspaceSource + actionsSource, /window\.confirm|\bconfirm\(/);
  assert.match(actionsSource, /<BottomSheet/);
  assert.match(actionsSource, /variant="danger"/);
  assert.match(actionsSource, /chat\.confirmDelete/);
  assert.match(actionsSource, /maxLength=\{AI_CHAT_TITLE_MAX_CHARACTERS\}/);
  assert.match(styles, /\.ai-chat-list-row \.ai-chat-list-menu \{[^}]*position:\s*absolute;/s);
  assert.match(styles, /\.ai-chat-list-row \.ai-chat-list-item \{[^}]*padding-right:\s*52px;/s);
});

test("the local signed-in preview can change the name in Settings", async () => {
  const { handleApi, seed } = await import("../scripts/preview-chat.mjs");
  const state = seed();
  const request = name => handleApi({
    request: () => ({
      url: () => "http://127.0.0.1/api/settings/name",
      method: () => name === undefined ? "GET" : "PUT",
      postDataJSON: () => ({ name }),
    }),
    fulfill: ({ body }) => JSON.parse(body),
    fallback: () => null,
  }, { state });
  assert.deepEqual(request(), { accountId: "preview-user", name: "Learner" });
  request("Lesya");
  assert.equal(request().name, "Lesya");
  request("");
  assert.equal(request().name, "");
});

test("the chat preview script stubs the signed-in API in a real browser without touching production paths", async () => {
  const [pkg, script, readme] = await Promise.all([
    readFile(new URL("../package.json", import.meta.url), "utf8"),
    readFile(new URL("../scripts/preview-chat.mjs", import.meta.url), "utf8"),
    readFile(new URL("../README.md", import.meta.url), "utf8"),
  ]);

  assert.equal(JSON.parse(pkg).scripts["preview:chat"], "node scripts/preview-chat.mjs");
  assert.match(readme, /npm run preview:chat/);
  assert.match(script, /PREVIEW_URL/);
  assert.match(script, /--mobile/);
  assert.match(script, /--headless/);
  assert.match(script, /npm run dev/);
  for (const endpoint of [
    String.raw`\/api\/session`,
    String.raw`\/api\/translate`,
    String.raw`\/api\/phrases`,
    String.raw`\/api\/ai\/chats`,
    String.raw`\/cancel`,
  ]) {
    assert.ok(script.includes(endpoint), endpoint);
  }
  for (const method of ['method === "PATCH"', 'method === "DELETE"']) {
    assert.ok(script.includes(method), method);
  }
});
