import test from "node:test";
import assert from "node:assert/strict";
import { templateIds, TEMPLATE_LIMITS } from "../lib/ai-chat/exercise/templates/contract.ts";
import { compositionExample, templates } from "../lib/ai-chat/exercise/templates/catalog.ts";
import { checkFields, editField, fieldAnswers, pendingFields, shownFields } from "../lib/ai-chat/exercise/templates/fields.ts";
import { latestExerciseSource, savedExercises } from "../lib/ai-chat/exercise/history.ts";
import { EXERCISE_INSTRUCTIONS, feedbackRequest, pastExerciseMessage } from "../lib/ai-chat/exercise/instructions.ts";
import { MAX_ANSWER, MAX_SOURCE, readExercise } from "../lib/ai-chat/exercise/protocol.ts";
import { correct, exercisePages, parseActivity, parseTemplate, responseText, reviewText } from "../lib/ai-chat/exercise/templates/model.ts";

test("the model examples and short or long variations pass the real attachment boundary", () => {
  for (const template of templateIds) {
    for (const n of [1, 3, 4, 6, 7, 10, 11, 37]) {
      const items = Array.from({length:n}, () => templates[template].example);
      const source = JSON.stringify({template, items});
      if (n === 1) assert.ok(EXERCISE_INSTRUCTIONS.includes("```unmumble-v1\n" + source + "\n```"));
      const message = "Try this.\n\n```unmumble-v1\n" + source + "\n```";
      const task = parseTemplate(readExercise(message).source);
      assert.deepEqual(task, {template, items});
      assert.equal(pastExerciseMessage("assistant", message), "Try this.");
      const pages = exercisePages(task);
      assert.deepEqual(pages.flat(), items.map((_,i) => i));
      if (template === "flashcards") assert.ok(pages.every(page => page.length === 1));
      if (template === "match-translations") {
        assert.ok(pages.every(page => page.length <= 5 && (n === 1 || page.length >= 2)));
      }
    }
  }
});

test("the model never sees a placeholder to imitate instead of an exercise", () => {
  const marker = "[Interactive template]";
  assert.ok(!EXERCISE_INSTRUCTIONS.includes(marker));
  assert.equal(pastExerciseMessage("assistant","Choose a word. "+marker), "Choose a word.");
  assert.equal(pastExerciseMessage("assistant",marker), "");
  assert.equal(pastExerciseMessage("assistant","Use it.\n[Interactive exercise]"), "Use it.");
  assert.equal(pastExerciseMessage("user",marker), marker);
  assert.equal(pastExerciseMessage("assistant","Ordinary reply.  \n"), "Ordinary reply.  \n");
});

test("flashcards accept a short bilingual pair or a full card, never executable fields", () => {
  const parse = items => parseTemplate(JSON.stringify({template:"flashcards", items}));
  const pair = {prompt:"gate", answer:"выход на посадку"};
  const full = {...pair, transcription:"/ɡeɪt/", example:"Go to gate seven."};
  assert.deepEqual(parse([pair, full])?.items, [pair, full]);
  assert.equal(parse([]), null);
  for (const extra of [{prompt:" "}, {answer:0}, {example:"x".repeat(181)}, {transcription:"a\nb"},
    {html:"<script>"}, {onClick:"alert()"}]) {
    assert.equal(parse([full, {...pair,...extra}]), null);
  }
});

test("the tutor sees the renderer's field and feedback limits", () => {
  const {phrase,word,hint,part,minParts,maxParts,alternatives} = TEMPLATE_LIMITS;
  for (const constraint of [
    `flashcard fields and joined sentences ${phrase}`, `gap answers and options ${word}`,
    `hints ${hint}`, `${minParts}–${maxParts} English parts`, `${part} characters each`,
    `${alternatives} alternatives`, `${MAX_ANSWER} characters`,
  ]) assert.ok(EXERCISE_INSTRUCTIONS.includes(constraint),constraint);
});

test("long phrases fit flashcards and sentences, including every accepted order", () => {
  const parse = (template, item) => parseTemplate(JSON.stringify({template, items:[item]}));
  const phrase = "x".repeat(180);
  const card = {prompt:phrase, answer:phrase, transcription:phrase, example:phrase};
  assert.ok(parse("flashcards", card));
  for (const key of Object.keys(card)) {
    assert.equal(parse("flashcards", {...card,[key]:phrase+"x"}), null);
  }
  assert.equal(parse("match-translations",{prompt:"x".repeat(97),answer:"перевод"}), null);
  const parts = ["a".repeat(45), "b".repeat(45), "c".repeat(45), "d".repeat(42)];
  const item = {prompt:phrase, parts, end:"?", accept:[[...parts].reverse()]};
  const task = parse("build-sentence",item);
  assert.ok(task);
  const answer = responseText(task.items[0],[3,2,1,0]);
  assert.equal(answer.length,181);
  assert.ok(correct(task.items[0],answer));
  assert.ok(reviewText(task.items,[0],[answer]).length <= MAX_ANSWER);
  const longer = [...parts.slice(0,3), parts[3]+"x"];
  assert.equal(parse("build-sentence",{...item,parts:longer,accept:[]}),null);
  assert.equal(parse("build-sentence",{...item,accept:[longer]}),null);
});

test("a single closed JSON template tolerates a follow-up sentence as ordinary text", () => {
  const task = {template:"gap-buttons", items:[templates["gap-buttons"].example]};
  const message = "Choose.\n```unmumble-v1\n" + JSON.stringify(task) + "\n```";
  const result = readExercise(message + "\n\nWant another?");
  assert.deepEqual(parseTemplate(result.source), task);
  assert.equal(result.intro, "Choose.\n\nWant another?");
  for (const suffix of [" inline", "\n" + message, "\n```html\n<p>Hi</p>\n```"]) {
    assert.equal(readExercise(message + suffix).source, null);
  }
});

test("sentence alternatives can capitalize a moved word but must keep every chunk", () => {
  const parts = ["I", "don't", "drink", "coffee", "in", "the", "morning"];
  const parse = first => parseTemplate(JSON.stringify({template:"build-sentence",items:[{
    prompt:"Я не пью кофе по утрам.", parts, end:".",
    accept:[[first, "the", "morning", "I", "don't", "drink", "coffee"]],
  }]}));
  const task = parse("In");
  assert.ok(task);
  assert.ok(correct(task.items[0], "in the morning I don't drink coffee."));
  assert.equal(responseText(task.items[0], [4,5,6,0,1,2,3]), "In the morning I don't drink coffee.");
  assert.equal(responseText(task.items[0], [4,5,6,0,1,2,3], false), "in the morning I don't drink coffee.");
  assert.equal(responseText(task.items[0], [4,5,6,0,1,3,2]), "in the morning I don't coffee drink.");
  assert.equal(parse("During"), null);
});

test("template styling is optional, bounded and cannot accept arbitrary CSS", () => {
  const data = {template:"gap-buttons",items:[templates["gap-buttons"].example]};
  const parse = theme => parseTemplate(JSON.stringify({...data, theme}));
  const theme = {accent:"#2563eb", fontSize:18, radius:0};
  assert.deepEqual(parse(theme), {...data, theme});
  for (const unsafe of [{accent:"url(x)"},{accent:"#ff00ff;display:none"},{fontSize:1},{radius:100},{color:"red"},{position:"fixed"}]) {
    assert.equal(parse(unsafe),null);
  }
  assert.match(EXERCISE_INSTRUCTIONS, /Unmumble.*default/);
});

test("style-only follow-ups are limited to saved data templates and can return to defaults", () => {
  const task = {template:"gap-input",items:[templates["gap-input"].example]};
  const row = (id, value) => ({id, status:"complete",role:"assistant",clientMessageId:id,
    content:"Try this.\n```unmumble-v1\n" + (typeof value === "string" ? value : JSON.stringify(value)) + "\n```"});
  const base = row("base",task);
  const blue = row("blue",{restyle:{accent:"#2563eb"}});
  const big = row("big",{restyle:{fontSize:19}});
  const reset = row("reset",{restyle:{}});
  const {exercises} = savedExercises([base,blue,big,reset]);
  const read = id => parseTemplate(exercises.get(id).source);
  assert.deepEqual(read("base"), task);
  assert.deepEqual(read("big"), {...task,theme:{accent:"#2563eb",fontSize:19}});
  assert.deepEqual(read("reset"),task);
  for (const before of [[],[row("html","<p>Custom</p>")],[{...base,role:"user"}],
    [{...base,status:"failed"}],[{...base,clientMessageId:"opening:1"}]]) {
    assert.equal(savedExercises([...before,blue]).exercises.get("blue").source,null);
  }
});

test("reject malformed templates, ambiguous options and undeclared instructions", () => {
  const {example: gap} = templates["gap-buttons"];
  const valid = {template:"gap-buttons", items:[gap]};
  for (const value of [
    {}, null, [], { ...valid, script:"bad" }, { ...valid, template:"__proto__" },
    { ...valid, template:"constructor" }, { ...valid, items:[] }, { ...valid, items:["hello"] },
    ...[{answer:"unknown"}, {prompt:"No gap"}, {prompt:"___ ___"}, {options:["do","do","take"]},
      {options:["do","Do ","take"]}, {options:["do"]}, {options:["do", ...Array.from({length:10}, (_,i) => String(i))]},
      {prompt:"x".repeat(181)+"___"}, {onclick:"bad"}].map(extra => ({...valid,items:[{...gap,...extra}]})),
  ]) assert.equal(parseTemplate(JSON.stringify(value)), null);
  assert.equal(parseTemplate("{"), null);
  assert.equal(parseTemplate(JSON.stringify(valid)+" ".repeat(MAX_SOURCE)), null);
});

test("typed answers allow configured alternatives but do not ignore meaning or punctuation", () => {
  const item = {prompt:"___ go.", answer:"I can't", accept:["I cannot"]};
  assert.ok(correct(item,"  I   CAN’T "));
  assert.ok(correct(item,"i cannot"));
  assert.ok(!correct(item,"I can"));
  assert.ok(!correct(item,"I cant"));
});

test("the tutor can distinguish the given translation from the assembled English answer", () => {
  const item = templates["build-sentence"].example;
  const task = {intro:"Build the sentence.",source:JSON.stringify({template:"build-sentence",items:[item]})};
  const read = (answer, source=task) => JSON.parse(feedbackRequest(answer,source).split("EXERCISE_DATA ")[1]);
  const text = reviewText([item,item],[0,1],["I haven't finished work yet.","I finished."]);
  assert.deepEqual(read(text),{task:task.intro,items:[
    {question:"1. "+item.prompt,learnerAnswer:"I haven't finished work yet."},
    {question:"2. "+item.prompt,learnerAnswer:"I finished."},
  ]});
  // Avoid guessing which side is the response for custom activities and ambiguous older rows.
  assert.equal(read(text,{intro:"Custom",source:"<p>Custom</p>"}).answer,text);
  const ambiguous = "1. A → B → C";
  assert.equal(read(ambiguous).answer,ambiguous);
});

test("each page can always be reviewed in full without disclosing keys or unsolved questions", () => {
  const items = Array.from({length:36}, (_,i) => ({
    prompt:"p".repeat(174)+i+" ___", answer:"secret", hint:"private",
  }));
  const task = parseTemplate(JSON.stringify({template:"gap-input",items}));
  const values = items.map(() => "a".repeat(TEMPLATE_LIMITS.word));
  for (const page of exercisePages(task)) {
    const text = reviewText(items,page,values);
    assert.ok(text.length <= MAX_ANSWER);
    assert.equal(text.split("\n").length,page.length);
    assert.doesNotMatch(text,/secret|private/);
  }
  values[0]="";
  assert.equal(reviewText(items,[0,1],values),"2. "+items[1].prompt+" → "+values[1]);
});

test("build-sentence keeps repeated chunks, valid alternate orders and final punctuation", () => {
  const item = {
    prompt: "Я ещё не закончил домашнее задание.",
    parts: ["I", "haven’t", "finished", "my homework", "yet"], end: ".",
    accept: [["I", "haven’t", "yet", "finished", "my homework"]],
    hint: "Начни с I haven’t.",
  };
  const parse = parts => parseTemplate(JSON.stringify({template:"build-sentence",items:parts}));
  const repeat = {prompt:"Кому он это дал?",parts:["Who","did","he","give","it","to"],end:"?"};
  const task = parse([item,repeat]);
  assert.ok(task);
  assert.deepEqual(exercisePages(task), [[0],[1]]);
  assert.ok(correct(item,"I haven't finished my homework yet."));
  assert.ok(correct(item,"I haven't yet finished my homework."));
  assert.ok(!correct(item,"I haven't finished yet my homework."));
  assert.ok(!correct(repeat,"Who did he give it to."));
  const twice = {prompt:"Я знаю, что знаю.",parts:["I","know","I","know"],end:"."};
  assert.ok(parse([twice]));
  for (const extra of [{parts:["alone"]},{parts:["a",""]},{parts:["same","same"]},
      {end:"<script>"},{parts:["a","word."]},{accept:[["I","know","know"]]},
      {accept:[["I","I","I","know"]]},{hint:"x".repeat(121)},{html:"<script>"}]) {
    assert.equal(parse([{...twice,...extra}]),null);
  }
});

test("the saved glare exercise survives an unused top-level answer and inert item metadata", () => {
  const items = Array.from({length:6}, (_, i) => ({prompt:"The ___ was intense. " + i, answer:"glare"}));
  const source = JSON.stringify({template:"gap-input", answer:"Six sentences about glare.",
    items:items.map(item => ({...item, topic:"light"}))});
  const task = parseTemplate(source);
  assert.deepEqual(task, {template:"gap-input", items});
  assert.ok(task.items.every(item => correct(item, "GLARE")));
});

test("the full mixed authoring example is runnable and retains the template controls", () => {
  const source = JSON.stringify(compositionExample);
  assert.ok(EXERCISE_INSTRUCTIONS.includes("```unmumble-v1\n" + source + "\n```"));
  assert.deepEqual(parseActivity(source), compositionExample);
  for (const template of ["gap-select", "gap-buttons"]) {
    for (const count of [2,3,4,10]) {
      const options = Array.from({length:count}, (_,i) => String(i));
      const data = {template,items:[{prompt:"Use ___.", answer:"1", options}]};
      assert.deepEqual(parseActivity(JSON.stringify(data)).sections,[data]);
    }
  }
});

test("only explicit field types render, and styles, keys and review sizes remain bounded", () => {
  const parse = fields => parseActivity(JSON.stringify({fields}));
  const field = {type:"input",label:"Why?",answer:"secret"};
  assert.deepEqual(parse([{...field,metadata:true}]).sections[0].fields,[field]);
  for (const bad of [
    {...field,type:"iframe"}, {...field,onClick:"go()"}, {...field,answer:9}, {type:"scale",label:"Rate",max:20},
    {...field,type:"choice",options:["yes","no"]}, {...field,type:"choice",options:["secret","Secret"]},
    {type:"reveal",text:"missing label"},
  ]) assert.equal(parse([bad]), null);
  assert.equal(parse(Array(20).fill(field)),null);
  for (const invalid of [{sections:[]}, {sections:[{sections:[{fields:[field]}]}]},
    {sections:[{fields:[field]}],items:[]}, {template:"missing",fields:[field]}]) {
    assert.equal(parseActivity(JSON.stringify(invalid)), null);
  }
  const task = parseTemplate(JSON.stringify({template:"gap-input",
    fields:[field, field], items:Array(20).fill({prompt:"I ___ a break.",answer:"take"})}));
  for (const page of exercisePages(task)) {
    const answers = task.items.map(() => "a".repeat(TEMPLATE_LIMITS.word));
    const text = reviewText(task.items,page,answers);
    const extras = page.map(i => [1,2].map(() => (i+1) + ". Why? → " + answers[i]).join("\n"));
    assert.ok([text,...extras].join("\n").length <= MAX_ANSWER);
  }
});

test("free layouts can respond to a previous field without leaking hidden values, scales or keys", () => {
  const fields = [{type:"input",label:"Past of go",answer:"went"},{type:"input",label:"Why?",when:"wrong"},
    {type:"text",text:"Irregular verb.",when:2},{type:"scale",label:"Confidence",max:5}];
  let values = {};
  const check = () => {values = checkFields(values, pendingFields(fields, values));};
  values[0] = editField(undefined, "go");
  assert.equal(values[0].misses,0);
  assert.equal(values[0].mark,undefined);
  check();
  values[0] = editField(values[0], "go");
  check();
  assert.equal(values[0].misses,1);
  values[1] = editField(undefined,"guess");
  values[3] = editField(undefined,"5");
  assert.deepEqual(pendingFields(fields, values), []);
  assert.deepEqual(fieldAnswers(fields,values),["Past of go → go","Why? → guess"]);
  values[0] = editField(values[0], "goed");
  check();
  assert.equal(shownFields(fields,values).length,4);
  values[0] = editField(values[0], "Went");
  assert.equal(values[0].mark,undefined);
  check();
  assert.equal(values[0].mark,"yes");
  assert.deepEqual(fieldAnswers(fields,values),["Past of go → Went"]);
});

test("revision context resolves only saved assistant activities and keeps the original unmodified", () => {
  const msg = (id, task) => ({id, role:"assistant",clientMessageId:id,
    content:"Task\n```unmumble-v1\n" + JSON.stringify(task) + "\n```"});
  const base = msg("a",compositionExample);
  const history = [base,msg("b",{restyle:{radius:8}}),{...msg("c",{}),role:"user"},msg("opening:s",{})];
  assert.deepEqual(JSON.parse(latestExerciseSource(history)),{...compositionExample,theme:{radius:8}});
  assert.equal(latestExerciseSource([base]),JSON.stringify(compositionExample));
  assert.equal(latestExerciseSource(history.slice(2)),undefined);
});

test("custom named disclosures are explicit, bounded and do not display stray keys or active attributes", () => {
  const item = {prompt:"A ___ of light.",answer:"glare",fields:{"Word family":"glaring",IPA:"/ɡleə/"}};
  const source = JSON.stringify({template:"gap-input",items:[item],answer:"never shown"});
  const section = parseActivity(source).sections[0];
  assert.deepEqual(section.items[0].fields,[
    {type:"reveal",label:"Word family",text:"glaring"}, {type:"reveal",label:"IPA",text:"/ɡleə/"},
  ]);
  assert.equal(Object.hasOwn(section,"answer"),false);
  assert.equal(parseActivity(JSON.stringify({fields:{"bad":"x".repeat(601)}})),null);
  assert.equal(parseActivity(JSON.stringify({fields:{onClick:"click"}})),null);
});
