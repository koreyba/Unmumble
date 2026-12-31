import { GapList } from "./gap-list";
import { SelectInput } from "../ui";
import type { TemplateProps } from "./session";

export function GapSelect({ rows }: TemplateProps) {
  return <GapList rows={rows} renderField={({ item, value, mark, answer, locked, index }) => (
    <SelectInput disabled={locked} aria-label={`${index+1}. ${item.prompt}`} value={value}
      data-mark={mark} aria-invalid={mark === "no"} onChange={event => answer(event.target.value)}>
      <option value="" disabled>—</option>
      {"options" in item && item.options.map(option => <option key={option}>{option}</option>)}
    </SelectInput>
  )} />;
}
