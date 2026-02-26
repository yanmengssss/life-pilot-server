import { gptMedel } from "../model";
import { generateWorkflowRouterPrompt } from "../prompt";
import {
  runBuildToDoStream,
  runWhatToDoStream,
  runRagStream,
  runTrivelStream,
  runHowToGoStream,
} from "..";

type RouterDecision = {
  workflow: "build_todo" | "what_to_do" | "trivel" | "howToGo" | "rag";
  confidence?: number;
  reason?: string;
};

function parseJsonSafely(text: string): RouterDecision | null {
  const clean = (text || "")
    .replace(/```json\s*/gi, "")
    .replace(/```\s*/g, "")
    .trim();
  try {
    const obj = JSON.parse(clean);
    if (
      obj &&
      (obj.workflow === "build_todo" ||
        obj.workflow === "what_to_do" ||
        obj.workflow === "trivel" ||
        obj.workflow === "howToGo" ||
        obj.workflow === "rag")
    ) {
      return obj as RouterDecision;
    }
    return null;
  } catch {
    return null;
  }
}

export const runSmartWorkflowStream = async function* (
  chatID: string,
  userID: string,
  userInput: string,
) {
  let full = "";
  const prompt = generateWorkflowRouterPrompt({ userQuery: userInput });

  yield {
    type: "think",
    node: "router",
    data: { content: "开始意图识别与工作流选择" },
  };
  const res = await gptMedel({
    promote: prompt,
    messages: [],
    language: "zh-CN",
  });
  for await (const delta of (res as any).fullStream) {
    if (!delta?.text) continue;
    if (delta.type === "text-delta") {
      full += delta.text;
    }
  }

  const decision = parseJsonSafely(full) ?? {
    workflow: "rag",
    reason: "fallback",
  };

  yield {
    type: "think",
    node: "router",
    data: {
      content: `已选择工作流: ${decision.workflow}${decision.reason ? `（理由：${decision.reason}）` : ""}`,
    },
  };

  if (decision.workflow === "build_todo") {
    for await (const ev of runBuildToDoStream(chatID, userID, userInput)) {
      yield ev;
    }
  } else if (decision.workflow === "what_to_do") {
    for await (const ev of runWhatToDoStream(chatID, userID, userInput)) {
      yield ev;
    }
  } else if (decision.workflow === "trivel") {
    for await (const ev of runTrivelStream(chatID, userID, userInput)) {
      yield ev;
    }
  } else if (decision.workflow === "howToGo") {
    for await (const ev of runHowToGoStream(chatID, userID, userInput)) {
      yield ev;
    }
  } else {
    for await (const ev of runRagStream(chatID, userID, userInput)) {
      yield ev;
    }
  }
};
