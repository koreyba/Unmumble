import test from "node:test";
import assert from "node:assert/strict";
import { readExercise, exerciseAnswerId, exerciseSourceId, MAX_SOURCE } from "../lib/ai-chat/exercise/protocol.ts";
import { reconcileAiChatOutboundTurn } from "../lib/ai-chat/client-recovery.ts";
import { compileExercise } from "../lib/ai-chat/exercise/markup.ts";
import { createExercise } from "../lib/ai-chat/exercise/runtime.ts";

const source = '<!--custom-style--><style>.choice { color: teal; font-weight: 600 }</style><input id="word"><button class="choice" id="check">Check</button><p id="out"></p>';
const script = code => source + '<script>' + code + '</script>';
const fence = '```unmumble-v1\n';
const packet = 'Try this.\n\n' + fence + source + '\n```';

test("only one bounded final v1 attachment is recognized", () => {
  assert.deepEqual(readExercise(packet), { intro: "Try this.", source });
  for (const plain of [source, '```html\n' + source + '\n```', 'quote ' + packet.slice(11)]) {
    assert.equal(readExercise(plain), null);
  }
  for (const malformed of [packet.slice(0,-1),packet + " more",packet + "\nMore.",packet + "\n" + packet, fence + 'x'.repeat(MAX_SOURCE + 1) + '\n```']) {
    assert.equal(readExercise(malformed)?.source, null);
  }
});

test("rejected submissions stay tagged on retry and never become a normal draft", () => {
  const clientMessageId = exerciseAnswerId("message-1");
  assert.equal(exerciseSourceId(clientMessageId), "message-1");
  const outbound = { clientMessageId, text: "My answer" };
  assert.deepEqual(reconcileAiChatOutboundTurn({ outbound, currentDraft: "", canonicalMessages: [] }),
    { accepted: false, draft: "", recoverable: outbound });
});

test("compiles only known elements, plain text, field properties and limited CSS", () => {
  const { nodes } = compileExercise(source);
  assert.deepEqual(nodes[1].style, {color:"teal", "font-weight":"600"});
  assert.equal(nodes[1].id, "check");
  assert.deepEqual(nodes[1].children, ["Check"]);
  const safe = compileExercise('<!--custom-style--><p style="color: red; position:fixed; background-image:url(x); font-size:99999px">Plain</p>');
  assert.deepEqual(safe.nodes[0].style, { color: "red" });
  for (const fragment of ['<iframe></iframe>','<img src="x">','<a href="/">go</a>', '<svg></svg>', '<form></form>',
    '<input type="file" id="file">', '<script src="/other"></script>', '<button id="x" onclick="run()">Click</button>',
    '<p id="x"></p><p id="x"></p>', '<div>'.repeat(22), '<br>'.repeat(350), '<p id="__proto__">x</p>']) {
    assert.throws(() => compileExercise(source + fragment), fragment.slice(0, 60));
  }
});

test("six-digit colors survive numeric size limits without allowing arbitrary CSS", () => {
  const { nodes } = compileExercise('<!--custom-style--><p style="color:#fff;background:#2563eb;border:1px solid #123456;width:4000px;padding:5000em;background-image:url(x)">Word</p>');
  assert.deepEqual(nodes[0].style, {color:"#fff", "background-color":"#2563eb", border:"1px solid #123456"});
});

test("the site owns the default appearance even when the model repeats earlier CSS", async () => {
  const html = '<style>p{color:red;font-size:30px}</style><p style="background:white;display:flex">Word</p>';
  const expected = { display:"flex" };
  assert.deepEqual(compileExercise(html).nodes[0].style,expected);
  const next = '<!--custom-style-->' + html;
  const app = await createExercise('<button id="go">Go</button><script>function act(){return {html:' + JSON.stringify(next) + '}}</script>');
  try { assert.deepEqual(app.act({id:"go",fields:{}}).nodes[0].style,expected); }
  finally { app.dispose(); }
});

test("JavaScript keeps local state but has no browser, network, messaging, native or server bindings", async () => {
  const app = await createExercise(script(`
    let n=0;
    function act(id, fields) {
      const names=['document','window','parent','location','fetch','XMLHttpRequest','WebSocket','postMessage','Worker','navigator','localStorage','indexedDB','importScripts','process','require','Capacitor'];
      return {text:{out: id + ++n + ':' + names.filter(k=>k in globalThis).join(',')},answer:fields.word};
    }`));
  try {
    assert.deepEqual(app.act({ id:"check", fields:{word:"I'm ready"} }), {text:{out:"check1:"},answer:"I'm ready"});
    assert.equal(app.act({id:"check", fields:{word:"again"}}).text.out,"check2:");
  } finally { app.dispose(); }
});

test("updates are bounded data, replacement HTML must pass the same compiler", async () => {
  for (const result of [{html:'<img src="x">'}, {html:'<script>1</script>'}, {send:'x'}, {hidden:{out:'yes'}},
    {answer:'x'.repeat(1600)}, {text:{out:[]}}, {answer:'x\u202Ey'}, {text:{missing:'x'}}]) {
    const app = await createExercise(script('function act(){return ' + JSON.stringify(result).replaceAll("<", "\\u003c") + '}'));
    try { assert.throws(() => app.act({id:"check",fields:{}})); } finally { app.dispose(); }
  }
});

test("runaway guest is interrupted", {timeout: 5000}, async () => {
  const app = await createExercise(script('function act(){while(true){}}'));
  try { assert.throws(() => app.act({id:"check", fields:{}})); } finally { app.dispose(); }
});

test("fields stay plain strings and dynamic steps keep the same isolated state", async () => {
  const app = await createExercise(script(`
    let word;
    function act(id, fields) {
      if (id === "check") {
        word = fields.word;
        return {html:'<button id="review">Review</button><span id="feedback"></span>'};
      }
      return {text:{feedback:word},disabled:{review:true},hidden:{feedback:false},answer:word};
    }`));
  try {
    const word = 'He said "go!" <img src=x>';
    const next = app.act({id:"check", fields:{word}});
    assert.equal(next.nodes[0].id, "review");
    assert.throws(() => app.act({id:"check", fields:{}}));
    assert.deepEqual(app.act({id:"review",fields:{}}),
      {text:{feedback:word}, disabled:{review:true}, hidden:{feedback:false}, answer:word});
  } finally { app.dispose(); }
});

test("oversized allocations and recursion fail within the VM and a fresh session still runs", async () => {
  for (const program of ['return {answer:"a".repeat(8_000_000)}', 'return act()']) {
    const app = await createExercise(script('function act(){' + program + '}'));
    try { assert.throws(() => app.act({id:"check", fields:{}})); } finally { app.dispose(); }
  }
  const fresh = await createExercise(script('function act(){return {answer:"ok"}}'));
  try { assert.equal(fresh.act({id:"check",fields:{}}).answer,"ok"); } finally { fresh.dispose(); }
});
