"use client";

import { useTranslate } from "@/app/components/interface-language";
import { useState } from "react";
import { listenHref } from "./focus-view";
import { SparkleIcon } from "./ai-chat-icons";
import { ButtonLink, PlayIcon } from "./ui";
import { signInHref } from "@/lib/client-session";

const examples = [
  {
    phrase: "by the way",
    question: "When would I say “by the way”?",
    answer: "Use it when you remember something you want to mention.",
    before: "“I’ll see you at six. ", match: "By the way", after: ", did you get my message?”",
  },
  {
    phrase: "I was gonna",
    question: "What does “I was gonna” mean?",
    answer: "It’s a casual way to say “I was going to.” You had a plan, but something may have changed.",
    before: "“", match: "I was gonna", after: " call you, but then you walked in.”",
  },
  {
    phrase: "all of a sudden",
    question: "How do I use “all of a sudden” in a story?",
    answer: "Use it when something happens quickly and takes you by surprise.",
    before: "“We were talking when ", match: "all of a sudden", after: " the lights went out.”",
  },
];

export function ChatExamples({ returnTo }: Readonly<{ returnTo: string }>) {
  const t = useTranslate();
  const [example, setExample] = useState(examples[0]);

  return (
    <div className="chat-samples">
      <section aria-labelledby="sample-phrases">
        <h2 id="sample-phrases">{t("Example chats")}</h2>
        <div className="sample-choices">
          {examples.map(item => (
            <button type="button" key={item.phrase} aria-pressed={item === example} onClick={() => setExample(item)}>
              {item.phrase}
            </button>
          ))}
        </div>
      </section>
      <section className="sample-thread" aria-live="polite" aria-label={t("Example conversation")}>
        <div className="ai-chat-message user">{example.question}</div>
        <div className="sample-reply">
          <SparkleIcon size={22} />
          <div>
            <p>{example.answer}</p>
            <p>{example.before}<mark>{example.match}</mark>{example.after}</p>
            <ButtonLink native variant="ghost" href={listenHref(example.phrase)}>
              <PlayIcon />{t("Listen in Practice")}
            </ButtonLink>
          </div>
        </div>
      </section>
      <div className="sample-account">
        <p>{t("Sign in to ask your own questions and save your chats.")}</p>
        <ButtonLink native href={signInHref(returnTo)} variant="primary">{t("Sign in with Google")}</ButtonLink>
      </div>
    </div>
  );
}
