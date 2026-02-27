import { StateGraph, START, END, Annotation } from "@langchain/langgraph";
import { BaseMessage } from "@langchain/core/messages";
import { gptMedel } from "../model";
import { generateTrivelAgentPrompt } from "../prompt";
import { getCurrentTimeNode, prepareContextNode } from "./commonNode";

// 2. 定义 Graph State
const GraphState = Annotation.Root({
  chatID: Annotation<string>,
  userID: Annotation<string>,
  userInput: Annotation<string>,
  current_time: Annotation<string>,
  manager_response: Annotation<string>,
  // 用于存放从 getHistory 获取并处理后的上下文
  history_context: Annotation<BaseMessage[]>,
  streamCallback: Annotation<((data: any) => void) | undefined>,
  // db_tasks 也加上以适配 commonNode 里可能会用到的属性
  db_tasks: Annotation<any[]>,
});

// 执行者节点 (原先的 executor / inspector 现合并为单一 planner)
const callPlannerNode = async (state: typeof GraphState.State) => {
  const prompt = generateTrivelAgentPrompt({
    userQuery: state.userInput,
    currentTime: state.current_time,
    history: JSON.stringify(state.history_context),
  });

  let fullResponse = "";
  state.streamCallback?.({
    type: "think",
    node: "planner",
    data: { content: "开始进行出行规划与分析..." },
  });

  const res = await gptMedel({
    promote: prompt.systemPrompt,
    messages: [{ role: "user", content: prompt.humanPrompt }],
    language: "zh-CN",
    useTools: true, // 开启 MCP 工具使用
  });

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
        data: { content: `\n[系统执行] 调用工具中: ${delta.toolName}...\n` },
      });
    } else if (delta.type === "tool-result") {
      state.streamCallback?.({
        type: "think",
        node: "planner",
        data: { content: `\n[系统执行] 工具运行完毕: ${delta.toolName}\n` },
      });
    }
  }

  ////console.log("trivel planner_response", fullResponse);
  return { manager_response: fullResponse };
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
export const runTrivelStream = async function* (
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
      db_tasks: [],
      history_context: [],
      manager_response: "",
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
