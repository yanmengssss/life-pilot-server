import { StateGraph, START, END, Annotation } from "@langchain/langgraph";
import { gptMedel } from "../model";
import { generateTrivelAgentPrompt } from "../prompt";
import { getCurrentTimeNode, prepareContextNode } from "./commonNode";

// 定义 Graph State
const GraphState = Annotation.Root({
  chatID: Annotation<string>,
  userID: Annotation<string>,
  userInput: Annotation<string>,
  current_time: Annotation<string>,
  history_context: Annotation<string>,
  streamCallback: Annotation<((data: any) => void) | undefined>,
});

// 执行者节点 (ReAct Agent)
const callPlannerNode = async (state: typeof GraphState.State) => {
  // //console.log(
  //   "trivel planner received history_context:",
  //   state.history_context,
  // );
  const prompt = generateTrivelAgentPrompt({
    userQuery: state.userInput,
    currentTime: state.current_time,
    history: state.history_context,
  });

  state.streamCallback?.({
    type: "think",
    node: "planner",
    data: { content: "开始规划出行路线..." },
  });

  const res = await gptMedel({
    promote: prompt.systemPrompt,
    messages: [{ role: "user", content: prompt.humanPrompt }],
    language: "zh-CN",
    useTools: true,
  });

  let fullResponse = "";
  for await (const delta of res.fullStream as any) {
    if (delta.type === "text-delta" && delta.text) {
      fullResponse += delta.text;
      state.streamCallback?.({
        type: "response",
        node: "planner",
        data: { content: delta.text },
      });
    } else if (delta.type === "tool-call") {
      state.streamCallback?.({
        type: "think",
        node: "planner",
        data: { content: `\n调用工具: ${delta.toolName}\n` },
      });
    } else if (delta.type === "tool-result") {
      state.streamCallback?.({
        type: "think",
        node: "planner",
        data: { content: `\n工具 ${delta.toolName} 调用完成\n` },
      });
    }
  }

  //console.log("planner_response", fullResponse);
  return {};
};

// --- 构建工作流图 ---
const workflow = new StateGraph(GraphState)
  .addNode("get_time", (state) =>
    getCurrentTimeNode<typeof GraphState.State>(state),
  )
  .addNode("prepare_context", (state) =>
    prepareContextNode<typeof GraphState.State>(state),
  )
  .addNode("planner", callPlannerNode)
  .addEdge(START, "get_time")
  .addEdge("get_time", "prepare_context")
  .addEdge("prepare_context", "planner")
  .addEdge("planner", END);

const app = workflow.compile();

// --- 导出流式函数 ---
export const runHowToGoStream = async function* (
  chatID: string,
  userID: string,
  userInput: string,
) {
  const chunkQueue: any[] = [];
  let resolveQueue: ((value: any) => void) | null = null;
  let isDone = false;

  const streamCallback = (data: any) => {
    if (resolveQueue) {
      resolveQueue(data);
      resolveQueue = null;
    } else {
      chunkQueue.push(data);
    }
  };

  const workflowPromise = app
    .invoke({
      chatID,
      userID,
      userInput,
      current_time: "",
      history_context: "",
      streamCallback,
    })
    .then(() => {
      isDone = true;
      if (resolveQueue) resolveQueue(null);
    })
    .catch((error) => {
      console.error("Workflow error:", error);
      isDone = true;
      if (resolveQueue) resolveQueue(null);
    });

  while (!isDone || chunkQueue.length > 0) {
    if (chunkQueue.length > 0) {
      yield chunkQueue.shift();
    } else if (!isDone) {
      const data = await new Promise<any>((resolve) => {
        resolveQueue = resolve;
      });
      if (data) yield data;
    }
  }
  await workflowPromise;
};
