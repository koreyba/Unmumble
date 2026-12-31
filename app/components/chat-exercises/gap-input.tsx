import { TEMPLATE_LIMITS } from "@/lib/ai-chat/exercise/templates/contract";
import { useTranslate } from "../interface-language";
import { Button, CheckIcon, TextInput } from "../ui";
import { GapList } from "./gap-list";
import type { TemplateProps } from "./session";

export function GapInput({ rows }: TemplateProps) {
  const t = useTranslate();
  return (
    <GapList rows={rows}
      renderField={({item, value, mark, answer, locked, index}) => (
        <TextInput disabled={locked} aria-label={`${index+1}. ${item.prompt}`} invalid={mark === "no"}
          autoCapitalize="none" autoComplete="off" autoCorrect="off" spellCheck={false}
          maxLength={TEMPLATE_LIMITS.word} data-mark={mark} value={value}
          onChange={event => answer(event.target.value, false)}
          onKeyDown={event => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing) {
              event.preventDefault();
              answer(value);
            }
          }}
        />
      )}
      renderBelow={({item, value, mark, answer, locked}) => (
        <div className="exercise-check">
          <Button size="sm" variant="soft" icon={<CheckIcon size={15} />}
            disabled={locked || !value.trim() || mark === "yes"} onClick={() => answer(value)}>
            {t("exercise.check")}
          </Button>
          {"hint" in item && item.hint && <small dir="auto">{item.hint}</small>}
        </div>
      )}
    />
  );
}
