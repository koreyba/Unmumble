import test from "node:test";
import assert from "node:assert/strict";
import { readGenerateMessagePayload } from "../lib/ai-chat/api-contracts.ts";
import { buildAiChatPrompt } from "../lib/ai-chat/prompts/vocabulary-practice.ts";
import { pastExerciseMessage } from "../lib/ai-chat/exercise/instructions.ts";
import { latestExerciseSource, savedExercises } from "../lib/ai-chat/exercise/history.ts";
import { createFixture } from "./helpers/learner-repositories.mjs";
import { splitAudio, voices, readVoice, markedTranscript, resolvePassage } from "../lib/chat-audio/contract.ts";

const preference = { voice: "bm_george", speed: 0.9 };
const audio = { ...preference, text: "Time to figure out the time.", words: ["figure out", "time"] };

test("only capable clients opt into the audio contract and never choose the stored default", () => {
  const request = { content: "Try it", clientMessageId: "client" };
  assert.deepEqual(readGenerateMessagePayload(request).value, request);
  assert.equal(readGenerateMessagePayload({ ...request, supportsChatAudio: true }).value.supportsChatAudio, true);
  assert.equal(readGenerateMessagePayload({ ...request, supportsChatAudio: preference }).ok, false);
  assert.equal(readGenerateMessagePayload({ ...request, audio: preference }).ok, false);
  const input = { explanationLanguage: "de", targets: [], history: [], currentUserMessage: "listen" };
  assert.doesNotMatch(buildAiChatPrompt(input).system, /af_heart/);
  const prompt = buildAiChatPrompt({ ...input, audio: preference }).system;
  assert.equal(voices.length, 28);
  for (const id of voices) assert.ok(prompt.includes(id));
  assert.ok(prompt.includes(JSON.stringify(preference)));
  assert.match(prompt, /Always include both voice and speed.*even when using the current default/);
  assert.match(prompt, /audio.text only.*read aloud.*listening practice.*new rendition/);
  assert.match(prompt, /ordinary questions, translations or voice comparisons/);
  assert.match(prompt, /learner.s device generates the audio automatically.*download.*playback.*Never claim.*already ready/);
  assert.doesNotMatch(buildAiChatPrompt({ ...input, audio: preference, exerciseFeedback: true }).system, /af_heart/);
});

test("voice discovery keeps samples at normal speed and pace changes learner-led", () => {
  const { system } = buildAiChatPrompt({
    explanationLanguage: "en", targets: [], history: [], audio: preference,
    currentUserMessage: "Show me the British voices.",
  });
  assert.match(system, /Discuss pace only when the learner explicitly asks/);
  assert.match(system, /Voice samples always play at normal speed/);
  assert.doesNotMatch(system, /ask about accent, gender and pace/);
});

test("remembering a voice requires a sample with a localized default action", () => {
  const { system } = buildAiChatPrompt({
    explanationLanguage: "ru", targets: [], history: [], audio: preference,
    currentUserMessage: "Запомни голос Эммы и темп 0,9.",
  });
  const instruction = system.split("\n").find(line => line.includes("asked to remember"));
  const example = instruction?.match(/\{"audio":\{"samples":\["[^"]+"\],"speed":[\d.]+\}\}/)?.[0];
  assert.ok(example, "include a single sample for confirmation");
  assert.deepEqual(splitAudio(example).audio, { samples: ["bf_emma"], speed: 0.9 });
  assert.match(instruction, /Use by default.*learner.s language/);
  assert.match(instruction, /voice and pace to future replies/);
  assert.doesNotMatch(system, /save button/);
});

test("audio is independently valid alone, with an exercise, and in the latest revision", () => {
  const section = { fields: [{ type: "text", text: "What happened?" }] };
  const source = JSON.stringify({ audio, sections: [section] });
  assert.deepEqual(splitAudio(source), { audio, exercise: JSON.stringify({ sections: [section] }) });
  assert.deepEqual(splitAudio(JSON.stringify({ audio })), { audio, exercise: null });
  const reply = (id, value) => ({ id, role: "assistant", clientMessageId: id, content: "```unmumble-v1\n" + value + "\n```" });
  const demos = reply("b", '{"audio":{"samples":["af_heart","bf_emma"],"speed":1}}');
  const reset = reply("c", '{"audio":{"reset":true}}');
  assert.equal(latestExerciseSource([reply("a", source), demos, reset]), source);
  assert.match(pastExerciseMessage("assistant", demos.content), /af_heart.*bf_emma/);
  assert.ok(!pastExerciseMessage("assistant", reply("a", source).content).includes(audio.text));
  assert.deepEqual(JSON.parse(latestExerciseSource([reply("a", source), reply("b", '{"restyle":{}}')])).audio, audio);
  const revisions = [reply("a", source), reply("b", '{"restyle":{}}')];
  const { exercises } = savedExercises(revisions.map(row => ({ ...row, status: "complete" })));
  assert.equal(exercises.get("a").inheritedAudio, undefined);
  assert.equal(exercises.get("b").inheritedAudio, true);
  assert.deepEqual(markedTranscript(audio.text, audio.words).filter(x => x.mark).map(x => x.text), ["Time", "figure out", "time"]);
  assert.deepEqual(markedTranscript("timeless", ["time"]), [{ text: "timeless", mark: false }]);
});

test("saved listening passages fill only missing parameters, independently of the current preference", () => {
  const passage = { text: audio.text, words: audio.words };
  for (const supplied of [{}, { voice: preference.voice }, { speed: preference.speed }, preference]) {
    const source = JSON.stringify({ audio: { ...passage, ...supplied } });
    const saved = latestExerciseSource([{
      id: "a", role: "assistant", clientMessageId: "a", content: "```unmumble-v1\n" + source + "\n```",
    }]);
    assert.deepEqual(splitAudio(saved), {
      audio: { ...passage, voice: "af_heart", speed: 1, ...supplied }, exercise: null,
    });
  }
  const sections = [{ fields: [{ type: "text", text: "What happened?" }] }];
  const mixed = splitAudio(JSON.stringify({ audio: passage, sections }));
  assert.deepEqual(mixed.audio, { ...passage, voice: "af_heart", speed: 1 });
  assert.deepEqual(JSON.parse(mixed.exercise), { sections });
});

test("new passages inherit only absent fields from the supplied voice preference", () => {
  const passage = { text: audio.text };
  for (const supplied of [{}, { voice: "bf_emma" }, { speed: 1.1 }, { voice: "af_heart", speed: 1 }]) {
    assert.deepEqual(resolvePassage({ ...passage, ...supplied }, preference), { ...passage, ...preference, ...supplied });
  }
  for (const patch of [
    { voice: undefined }, { speed: undefined }, { voice: null }, { speed: null },
    { speed: "1" }, { speed: 0 }, { voice: "unknown" }, { extra: true },
  ]) assert.equal(resolvePassage({ ...passage, ...patch }, preference), undefined);
  for (const action of [{ samples: ["bf_emma"], speed: 1 }, { reset: true }, preference, null]) {
    assert.equal(resolvePassage(action, preference), undefined);
  }
});

test("missing passage parameters never relax voice settings, sample or reset validation", () => {
  for (const value of [
    { voice: "af_heart" }, { speed: 1 }, { samples: ["af_heart"] }, { reset: true, speed: 1 },
    { text: audio.text, voice: null }, { text: audio.text, speed: "1" }, { text: audio.text, samples: ["af_heart"] },
  ]) {
    const source = JSON.stringify({ audio: value });
    assert.deepEqual(splitAudio(source), { exercise: source });
    assert.equal(readVoice(JSON.stringify(value)), null);
  }
});

test("untrusted attachments cannot select a URL, run code, render non-English scripts, or write a preference", () => {
  for (const patch of [
    { text: " " }, { text: "Hello мир" }, { text: "A".repeat(1601) }, { text: "<audio>" },
    { text: "https://example.com" }, { speed: 0 }, { speed: 12 }, { voice: "xx_private" },
    { save: true }, { url: "https://example.com" }, { words: ["*"] },
  ]) assert.equal(splitAudio(JSON.stringify({ audio: { ...audio, ...patch } })).audio, undefined);
  assert.equal(readVoice('{"voice":"af_heart","speed":1,"inject":true}'), null);
  assert.equal(readVoice("invalid"), null);
  const samples = { samples: ["bf_emma", "af_heart"], speed: 1 };
  assert.deepEqual(splitAudio(JSON.stringify({ audio: samples })).audio, samples);
  assert.deepEqual(splitAudio('{"audio":{"reset":true}}').audio, { reset: true });
});

test("generation uses only the signed-in user's current voice in new chats", async t => {
  const { repository, sqlite } = createFixture(t);
  sqlite.prepare("UPDATE users SET chat_voice = ? WHERE id = 'user-a'").run(JSON.stringify(preference));
  const chat = await repository.createChat("user-a");
  assert.deepEqual((await repository.getGenerationSettings("user-a", chat.id)).chatVoice, preference);
  assert.equal(await repository.getGenerationSettings("user-b", chat.id), null);
  sqlite.exec("UPDATE users SET chat_voice = NULL WHERE id = 'user-a'");
  assert.equal((await repository.getGenerationSettings("user-a", chat.id)).chatVoice, undefined);
});
