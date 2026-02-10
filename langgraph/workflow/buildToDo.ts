import { StateGraph, START, END, Annotation } from "@langchain/langgraph";
import { BaseMessage } from "@langchain/core/messages";
import { deepspeakModel, geminiModel, openaiModel } from "../model";
import {
  generateBuildToDoExecutorPrompt,
  generateBuildToDoInspectorPrompt,
} from "../prompt";
import { Task } from "../../prisma-mysql-client";
import { getCurrentTimeNode, prepareContextNode } from "./commonNode";

// 2. 定义 Graph State
const GraphState = Annotation.Root({
  chatID: Annotation<string>,
  userID: Annotation<string>,
  userInput: Annotation<string>,
  current_time: Annotation<string>,
  db_tasks: Annotation<Task[]>,
  inspector_feedback: Annotation<string>,
  executor_response: Annotation<string>,
  manager_response: Annotation<string>,
  // 用于存放从 getHistory 获取并处理后的上下文
  history_context: Annotation<BaseMessage[]>,
  streamCallback: Annotation<((data: any) => void) | undefined>,
});

// 执行者节点
const callExecutorNode = async (state: typeof GraphState.State) => {
  const prompt = generateBuildToDoExecutorPrompt({
    userQuery: state.userInput,
    history: JSON.stringify(state.history_context), // 直接使用处理好的历史上下文
    currentTime: state.current_time,
    taskData: JSON.stringify(state.db_tasks),
    lastResponse: state.executor_response,
    inspectorFeedback: state.inspector_feedback,
  });

  let fullResponse = "";
  state.streamCallback?.({
    type: "think",
    node: "executor",
    data: { content: "开始调用执行者" },
  });
  const res = await deepspeakModel(prompt);
  for await (const delta of res.fullStream as any) {
    console.log("delta", delta, delta.text);
    if (!delta.text) continue;
    if (delta.type === "text-delta") {
      fullResponse += delta.text;
    }
    state.streamCallback?.({
      type: "think",
      node: "executor",
      data: { content: delta.text },
    });
  }
  console.log("executor_response", fullResponse);
  // 此时不需要返回 messages 供 reducer 自动合并，因为你在外部保存
  return { executor_response: fullResponse };
};

// 检查者节点
const callInspectorNode = async (state: typeof GraphState.State) => {
  const prompt = generateBuildToDoInspectorPrompt({
    userQuery: state.userInput,
    history: JSON.stringify(state.history_context), // 直接使用处理好的历史上下文
    currentTime: state.current_time,
    taskData: JSON.stringify(state.db_tasks),
    executorResponse: state.executor_response,
    historyFeedback: state.inspector_feedback,
  });

  let fullResponse = "";
  state.streamCallback?.({
    type: "think",
    node: "inspector",
    data: { content: "\n 开始调用检查者 \n" },
  });

  const res = await deepspeakModel(prompt);
  for await (const delta of res.fullStream as any) {
    if (!delta.text) continue;
    if (delta.type === "text-delta") fullResponse += delta.text;
    state.streamCallback?.({
      type: "think",
      node: "inspector",
      data: { content: delta.text },
    });
  }
  console.log("inspector_feedback", fullResponse);
  return { inspector_feedback: fullResponse };
};

// 格式化输出节点
const formatResponseNode = async (state: typeof GraphState.State) => {
  let content = "";
  try {
    // 清理可能的 markdown 标记
    const cleanJson = (state.executor_response || "")
      .replace(/```json\s*/g, "")
      .replace(/```\s*/g, "")
      .trim();

    const data = JSON.parse(cleanJson);
    const list = data.list || [];
    const tips = data.tips || "";

    // 格式化：tips 普通文本，list 代码块
    content = `${tips}\n\n\`\`\`json\n${JSON.stringify(list, null, 2)}\n\`\`\``;
  } catch (e) {
    console.error("Format response error", e);
    // 降级处理：直接返回原内容
    content = state.executor_response;
  }

  state.streamCallback?.({
    type: "think",
    node: "formatter",
    data: { content: "\n 正在重新格式化内容... \n" },
  });

  // 模拟流式输出最终结果，让前端能像接收 manager 回复一样接收
  state.streamCallback?.({
    type: "response", // 使用 response 类型，前端应该是监听这个渲染
    node: "formatter",
    data: { content: content },
  });

  console.log("formatted_response", content);
  return { manager_response: content }; // 复用 manager_response 字段，或者新建字段
};

const shouldContinueToFormatter = (
  state: typeof GraphState.State,
): "formatter" | "executor" => {
  try {
    console.log("这里是分发者", state.inspector_feedback);
    let feedbackStr = (state.inspector_feedback || "")
      .replace(/```json\s*/g, "")
      .replace(/```\s*/g, "")
      .trim();
    state.streamCallback?.({
      type: "think",
      node: "manager",
      data: { content: "\n 开始判定结果 \n" },
    });
    const feedback = JSON.parse(feedbackStr);
    return feedback.pass === true ? "formatter" : "executor"; // Pass -> Formatter
  } catch (error) {
    return "executor";
  }
};

// --- 构建工作流图 ---
const workflow = new StateGraph(GraphState)
  .addNode("get_time", (state) =>
    getCurrentTimeNode<typeof GraphState.State>(state),
  )
  .addNode("prepare_context", (state) =>
    prepareContextNode<typeof GraphState.State>(state),
  )
  .addNode("executor", callExecutorNode)
  .addNode("inspector", callInspectorNode)
  .addNode("formatter", formatResponseNode) // 新增格式化节点
  .addEdge(START, "get_time")
  .addEdge("get_time", "prepare_context")
  .addEdge("prepare_context", "executor")
  .addEdge("executor", "inspector")
  .addConditionalEdges("inspector", shouldContinueToFormatter, {
    formatter: "formatter",
    executor: "executor",
  })
  .addEdge("formatter", END); // 结束

const app = workflow.compile();

// --- 导出流式函数 ---
export const runBuildToDoStream = async function* (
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
      inspector_feedback: "",
      executor_response: "",
      manager_response: "",
      streamCallback,
    })
    .then(() => {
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
