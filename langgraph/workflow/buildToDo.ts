import {
  StateGraph,
  START,
  END,
  Annotation,
  interrupt,
  Command,
  MemorySaver,
} from "@langchain/langgraph";
import { randomUUID } from "crypto";
import { BaseMessage } from "@langchain/core/messages";
import { gptMedel } from "../model";
import {
  generateBuildToDoExecutorPrompt,
  generateBuildToDoInspectorPrompt,
} from "../prompt";
import { Task } from "../../prisma-mysql-client";
import { getCurrentTimeNode, prepareContextNode } from "./commonNode";
import { mcpClient } from "../../utils/mcp";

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
  list: Annotation<string>,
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
  const res = await gptMedel({
    promote: prompt.systemPrompt,
    messages: [{ role: "user", content: prompt.humanPrompt }],
    language: "zh-CN",
  });
  for await (const delta of res.fullStream as any) {
    //console.log("delta", delta, delta.text);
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
  //console.log("executor_response", fullResponse);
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

  const res = await gptMedel({
    promote: prompt.systemPrompt,
    messages: [{ role: "user", content: prompt.humanPrompt }],
    language: "zh-CN",
  });
  for await (const delta of res.fullStream as any) {
    if (!delta.text) continue;
    if (delta.type === "text-delta") fullResponse += delta.text;
    state.streamCallback?.({
      type: "think",
      node: "inspector",
      data: { content: delta.text },
    });
  }
  //console.log("inspector_feedback", fullResponse);
  return { inspector_feedback: fullResponse };
};

// 格式化输出节点
const formatResponseNode = async (state: typeof GraphState.State) => {
  let content = "";
  let listStr = "";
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
    listStr = JSON.stringify(list, null, 2);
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

  // 必须通过 return 返回 list，直接修改 state.list 不会被 checkpoint 持久化
  // 这样在 interrupt 恢复后 saveToMcpNode 才能拿到正确的 list 数据
  return { manager_response: content, list: listStr };
};

// 调用 MCP 保存任务节点
const saveToMcpNode = async (state: typeof GraphState.State) => {
  const tasks = JSON.parse(state.list);
  const results = [];
  //console.log("tasks", tasks);
  state.streamCallback?.({
    type: "think",
    node: "save_to_mcp",
    data: { content: "正在调用mcp保存任务..." },
  });

  for (const task of tasks) {
    try {
      const result = await mcpClient.callTool("create_task", {
        ...task,
        userID: state.userID,
      });
      //console.log("result", result);
      results.push(`✅ 任务 "${task.title}" 创建成功`);
    } catch (error) {
      console.error(`Failed to create task "${task.title}"`, error);
      results.push(`❌ 任务 "${task.title}" 创建失败: ${error}`);
    }
  }

  const finalResponse = results.join("\n");
  //console.log("results", finalResponse);
  // Send final response update
  state.streamCallback?.({
    type: "response",
    node: "save_to_mcp",
    data: { content: finalResponse },
  });

  state.streamCallback?.({
    type: "refresh",
    node: "save_to_mcp",
    data: { content: "refresh" },
  });

  return { manager_response: finalResponse };
};

// 用户判断节点：中断等待用户 accept/reject
const userJudgmentNode = async (state: typeof GraphState.State) => {
  // 发送 confirm 事件通知前端展示 accept/reject 按钮
  state.streamCallback?.({
    type: "confirm",
    node: "user_judgment",
    data: { content: state.manager_response },
  });

  // 中断工作流，等待用户决定
  const userDecision = interrupt("等待用户确认：accept 或 reject");
  //console.log("[userJudgmentNode] userDecision:", userDecision);
  //console.log("[userJudgmentNode] state.list:", state.list);

  // 用户选择 reject，设置 inspector_feedback 并返回让 executor 重新执行
  if (userDecision === "reject") {
    return {
      inspector_feedback: "用户拒绝",
    };
  }

  // 用户选择 accept，直接返回不做修改
  return {};
};

// 用户判断后的路由：accept → save_to_mcp, reject → executor
const routeAfterJudgment = (
  state: typeof GraphState.State,
): "save_to_mcp" | "executor" => {
  //console.log(
  // "[routeAfterJudgment] inspector_feedback:",
  //   state.inspector_feedback,
  // );
  // 如果 inspector_feedback 是 "用户拒绝"，说明用户 reject 了
  if (state.inspector_feedback === "用户拒绝") {
    return "executor";
  }

  return "save_to_mcp";
};

const shouldContinueToFormatter = (
  state: typeof GraphState.State,
): "formatter" | "executor" => {
  try {
    //console.log("这里是分发者", state.inspector_feedback);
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
const checkpointer = new MemorySaver();

const workflow = new StateGraph(GraphState)
  .addNode("get_time", (state) =>
    getCurrentTimeNode<typeof GraphState.State>(state),
  )
  .addNode("prepare_context", (state) =>
    prepareContextNode<typeof GraphState.State>(state),
  )
  .addNode("executor", callExecutorNode)
  .addNode("inspector", callInspectorNode)
  .addNode("formatter", formatResponseNode)
  .addNode("user_judgment", userJudgmentNode)
  .addNode("save_to_mcp", saveToMcpNode)
  .addEdge(START, "get_time")
  .addEdge("get_time", "prepare_context")
  .addEdge("prepare_context", "executor")
  .addEdge("executor", "inspector")
  .addConditionalEdges("inspector", shouldContinueToFormatter, {
    formatter: "formatter",
    executor: "executor",
  })
  .addEdge("formatter", "user_judgment") // formatter 后进入用户判断
  .addConditionalEdges("user_judgment", routeAfterJudgment, {
    save_to_mcp: "save_to_mcp",
    executor: "executor",
  })
  .addEdge("save_to_mcp", END);

const app = workflow.compile({ checkpointer });

// --- 导出流式函数 ---

/**
 * 首次执行工作流，运行到 user_judgment 节点时会中断，
 * 返回 thread_id 供后续 resume 使用
 */
export const runBuildToDoStream = async function* (
  chatID: string,
  userID: string,
  userInput: string,
) {
  const chunkQueue: any[] = [];
  let resolveQueue: ((value: any) => void) | null = null;
  let isDone = false;
  const threadId = randomUUID();

  const streamCallback = (data: any) => {
    if (resolveQueue) {
      resolveQueue(data);
      resolveQueue = null;
    } else {
      chunkQueue.push(data);
    }
  };

  const workflowPromise = app
    .invoke(
      {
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
      },
      { configurable: { thread_id: threadId } },
    )
    .then(() => {
      isDone = true;
      if (resolveQueue) resolveQueue(null);
    })
    .catch(() => {
      // interrupt 会导致 invoke 提前结束，这里不作为错误处理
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

  // 最后 yield thread_id，供前端保存用于后续 resume
  yield {
    type: "thread_id",
    node: "system",
    data: { content: threadId },
  };
};

/**
 * 恢复工作流：用户做出 accept / reject 决定后调用
 * @param threadId - 之前工作流返回的 thread_id
 * @param decision - "accept" 或 "reject"
 */
export const resumeBuildToDoStream = async function* (
  threadId: string,
  decision: "accept" | "reject",
) {
  const chunkQueue: any[] = [];
  let resolveQueue: ((value: any) => void) | null = null;
  let isDone = false;
  let workflowError: any = null;

  //console.log(
  // "[resumeBuildToDoStream] Starting with threadId:",
  //   threadId,
  //   "decision:",
  //   decision,
  // );

  // 获取当前状态，重新注入 streamCallback
  const currentState = await app.getState({
    configurable: { thread_id: threadId },
  });
  //console.log("[resumeBuildToDoStream] Current state next:", currentState.next);
  //console.log(
  // "[resumeBuildToDoStream] Current state tasks:",
  //   currentState.tasks,
  //   );
  //console.log(
  // "[resumeBuildToDoStream] Current state list:",
  // currentState.values?.list,
  // );
  //console.log(
  // "[resumeBuildToDoStream] Current state inspector_feedback:",
  //   currentState.values?.inspector_feedback,
  //   );

  const streamCallback = (data: any) => {
    //console.log(
    // "[resumeBuildToDoStream] streamCallback called with:",
    // data?.type,
    // data?.node,
    // );
    if (resolveQueue) {
      resolveQueue(data);
      resolveQueue = null;
    } else {
      chunkQueue.push(data);
    }
  };

  // 更新 state 中的 streamCallback
  await app.updateState(
    { configurable: { thread_id: threadId } },
    { streamCallback },
  );

  // 使用 Command 恢复工作流，传入用户决定
  const workflowPromise = app
    .invoke(new Command({ resume: decision }), {
      configurable: { thread_id: threadId },
    })
    .then((result) => {
      //console.log("[resumeBuildToDoStream] Workflow completed successfully");
      isDone = true;
      if (resolveQueue) resolveQueue(null);
    })
    .catch((error) => {
      console.error("[resumeBuildToDoStream] Workflow error:", error);
      workflowError = error;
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

  // 如果有错误，通过 yield 发送错误信息给前端
  if (workflowError) {
    yield {
      type: "error",
      node: "system",
      data: {
        content: `工作流执行出错: ${workflowError.message || workflowError}`,
      },
    };
  }
};
