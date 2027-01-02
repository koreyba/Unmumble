import { clientLanguage } from "@/lib/learning-language";
import { useLayoutEffect, useRef, useState } from "react";
import { ChevronRightIcon } from "@/app/components/ui";

function highlightPhrase(context: string, text: string) {
  const literal = text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/['’]/g, "['’]");
  const match = new RegExp(`(?<![\\p{L}\\p{N}])${literal}(?![\\p{L}\\p{N}])`, "iu").exec(context);
  if (!match) return <span>{context}</span>;
  return (
    <>
      <span className="phrase-context__before">{context.slice(0, match.index)}</span>
      <mark>{match[0]}</mark>
      <span>{context.slice(match.index + match[0].length)}</span>
    </>
  );
}

export function PhraseContext({ context, text }: Readonly<{ context: string; text: string }>) {
  const container = useRef<HTMLDivElement>(null);
  const lineRef = useRef<HTMLSpanElement>(null);
  const [clipped, setClipped] = useState(false);
  const [expanded, setExpanded] = useState(false);

  useLayoutEffect(() => {
    const element = container.current;
    if (!element || expanded) return;
    const measure = () => {
      const line = lineRef.current;
      if (!line) return;
      // The chevron takes up space only when clipped. Compare against the whole row.
      const width = Array.from(line.children).reduce((sum, part) => sum + part.scrollWidth, 0);
      setClipped(width > element.clientWidth);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [context, text, expanded]);

  const line = <span ref={lineRef} className="phrase-context__line">{highlightPhrase(context, text)}</span>;
  return (
    <div className="phrase-row__context" ref={container} lang={clientLanguage()}>
      {clipped ? (
        <button type="button" aria-expanded={expanded} aria-label={context} onClick={() => setExpanded(!expanded)}>
          {line}
          <ChevronRightIcon size={14} />
        </button>
      ) : line}
    </div>
  );
}
