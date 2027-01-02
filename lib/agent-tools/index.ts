import { learningLanguage } from "@/lib/learning-context";
import { languages } from "@/lib/learning-language";
import { catalogTools } from "./catalog";
import type { AgentTool, ToolContext } from "./define";
import { exampleTools } from "./examples";
import { listeningTools } from "./listening";
import { practiceMemoryTools } from "./practice-memory";
import { vocabularyTools } from "./vocabulary";

/** Every tool available to an agent. Add new tools here to publish them to MCP and the AI chat. */
export function agentTools(context: ToolContext): AgentTool[] {
  return [
    ...vocabularyTools(context),
    ...practiceMemoryTools(context),
    ...(languages[learningLanguage()].catalog ? catalogTools(context) : []),
    ...(context.canUseExamples ? exampleTools(context) : []),
    ...listeningTools(context),
  ];
}
