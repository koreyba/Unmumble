// Build an offline language and motion sampler directly from the chat assets.
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { renderToStaticMarkup } from "react-dom/server";
import { build } from "esbuild";
import { chatActivities } from "../lib/ai-chat/activity/contract.ts";
import { activityCopy, activityIconFor } from "../lib/ai-chat/activity/copy.ts";

const icon = await build({
  entryPoints: ["app/components/ai-chat/activity-icon.tsx"], bundle: true, write: false,
  format: "esm", platform: "node", define: { "process.env.NODE_ENV": '"production"' },
});
const { ActivityIcon } = await import("data:text/javascript;base64," + Buffer.from(icon.outputFiles[0].contents).toString("base64"));
const styles = await readFile("app/styles/chat-activity.css", "utf8");
const logo = (await readFile("public/brand/app.svg")).toString("base64");
const icons = Object.fromEntries(chatActivities.map(phase =>
  [phase, activityCopy[phase].map(key => activityIconFor(phase, key))]));
const data = {};
for (const file of await readdir("locales")) {
  if (!file.endsWith(".json")) continue;
  const catalog = JSON.parse(await readFile("locales/" + file, "utf8"));
  data[file.slice(0, -5)] = Object.fromEntries(chatActivities.map(phase =>
    [phase, activityCopy[phase].map(key => catalog[key])]));
}
const labels = {
  waiting: "Ожидание", thinking: "Размышление", vocabulary: "Поиск в словаре",
  progress: "Анализ прогресса", tool: "Инструмент", exercise: "Создание упражнения",
  checking: "Проверка ответа", writing: "Написание ответа", finishing: "Сохранение",
};
const html = `<!DOCTYPE html>
<html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Unmumble · Индикатор ответа</title>
<style>
${styles}
* { box-sizing: border-box }
:root { color-scheme: light dark; --paper:#fdfcf9; --ink:#20201f; --quiet:#706f6b; --accent-ink:#b83121 }
@media(prefers-color-scheme:dark) { :root { --paper:#141416; --ink:#f7f5f2; --quiet:#aca9a6; --play:#ff8876; --accent-ink:#ff8876 } }
body { margin:0; background:var(--paper); color:var(--ink); font:16px/1.5 system-ui; display:grid; min-height:100svh; place-items:center }
main { width:min(540px, 90vw); padding:24px 0 }
header,footer,nav { display:flex; align-items:center; gap:10px }
header { font-size:19px; font-weight:650; letter-spacing:-.04em }
img { border-radius:10px }
select,button { background:var(--paper); color:var(--ink); font:500 14px system-ui; border:1px solid color-mix(in srgb,var(--ink) 18%,transparent); padding:0 12px; height:42px; border-radius:12px; cursor:pointer }
button:hover:enabled,select:hover { border-color:var(--accent-ink) }
button:disabled { opacity:.4; cursor:default }
#lang { margin-left:auto }
article { padding:30px 0; margin:18px 0; border-block:1px solid color-mix(in srgb,var(--ink) 12%,transparent) }
p { max-width:87%; width:fit-content; margin:0 0 24px auto; padding:10px 16px; background:color-mix(in srgb,var(--ink) 6%,transparent); border-radius:20px 20px 6px }
#cue { min-height:50px; display:flex; align-items:center }
nav { flex-wrap:wrap; justify-content:center; gap:5px }
nav button { width:54px; height:54px; padding:0; border-color:transparent; display:grid; place-items:center }
nav button[aria-pressed=true] { border-color:var(--accent-ink); background:color-mix(in srgb,var(--accent-ink) 8%,transparent) }
footer { margin-top:14px; justify-content:space-between; font-size:14px; color:var(--quiet) }
footer button { flex-shrink:0 }
@media (max-width:585px) { nav { max-width:295px; margin:auto } nav button { width:51px; height:51px } }
</style>
<main>
<header><img alt="" width="34" height="34" src="data:image/svg+xml;base64,${logo}">Unmumble
<select id="lang" aria-label="Язык фраз">${Object.keys(data).map(lang =>
    `<option value="${lang}" ${lang === "ru" ? "selected" : ""}>${lang.toUpperCase()}</option>`).join("")}</select></header>
<article><p id="prompt"></p><div id="cue"></div></article>
<nav aria-label="Этап ответа">${chatActivities.map(phase =>
    `<button value="${phase}" title="${labels[phase]}" aria-label="${labels[phase]}"></button>`).join("")}</nav>
<footer><span id="phase"></span><button id="variant">Другая фраза</button></footer></main>
${chatActivities.map(activity => `<template id="${activity}"><div class="chat-activity" data-activity="${activity}">${renderToStaticMarkup(ActivityIcon({ activity }))}<span></span></div></template>`).join("")}
<script>
const data=${JSON.stringify(data).replaceAll("<", "\\u003c")};
const icons=${JSON.stringify(icons)};
const byId=id=>document.getElementById(id);
const lang=byId('lang'), buttons=document.querySelectorAll('nav button'), cue=byId('cue'), variant=byId('variant');
const prompts={progress:'Как у меня дела с повторением?',vocabulary:'Какие слова я добавил вчера?',tool:'Добавь «figure out» в мой словарь.',checking:'I figured it out.'};
let offset=1, selected=buttons[0];
function render() {
  const name=selected.value, choices=data[lang.value][name];
  for(const button of buttons) button.setAttribute('aria-pressed',String(button===selected));
  byId('phase').textContent=selected.title;
  byId('prompt').textContent=prompts[name] || 'Сделай упражнение с моими словами.';
  cue.lang=lang.value;
  const index=offset%choices.length;
  cue.replaceChildren(byId(icons[name][index]).content.cloneNode(true));
  cue.firstElementChild.dataset.activity=name;
  cue.querySelector('span').textContent=choices[index];
  variant.disabled=choices.length===1;
}
lang.onchange=render;
for(const button of buttons){
  button.append(byId(button.value).content.querySelector('svg').cloneNode(true));
  button.onclick=()=>{selected=button;offset=0;render()};
}
variant.onclick=()=>{offset++;render()};
render();
</script></html>`;
await mkdir("outputs", { recursive: true });
await writeFile("outputs/chat-activity.html", html);
console.log("outputs/chat-activity.html");
