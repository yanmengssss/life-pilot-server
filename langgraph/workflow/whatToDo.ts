import { StateGraph, START, END, Annotation } from "@langchain/langgraph";
import dayjs from "dayjs";
import {
  BaseMessage,
  HumanMessage,
  trimMessages,
} from "@langchain/core/messages";
import { prisma } from "../../DB/mysql";
import { gptMedel } from "../model";
import {
  generateWhatToDoExecutorPrompt,
  generateWhatToDoInspectorPrompt,
  generateWhatToDoManagerPrompt,
} from "../prompt";
import { Task } from "../../prisma-mysql-client";
import { getHistory } from "../../utils/coze";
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
  const prompt = generateWhatToDoExecutorPrompt({
    userQuery: state.userInput,
    history: JSON.stringify(state.history_context), // 直接使用处理好的历史上下文
    currentTime: state.current_time,
    taskData: JSON.stringify(state.db_tasks),
    lastResponse: state.executor_response,
    inspectorFeedback: state.inspector_feedback,
  });

  let fullResponse = "";
  // const stream = await deepspeakModel.stream(prompt);

  // for await (const chunk of stream) {
  //   const content = chunk.content as string;
  //   fullResponse += content;
  //   if (state.streamCallback && content) {
  //     state.streamCallback({
  //       type: "think",
  //       node: "executor",
  //       data: { content },
  //     });
  //   }
  // }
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
    ////console.log("delta", delta, delta.text);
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
  ////console.log("executor_response", fullResponse);
  // 此时不需要返回 messages 供 reducer 自动合并，因为你在外部保存
  return { executor_response: fullResponse };
};

// 检查者节点
const callInspectorNode = async (state: typeof GraphState.State) => {
  const prompt = generateWhatToDoInspectorPrompt({
    history: JSON.stringify(state.history_context),
    userQuery: state.userInput,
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
  // const stream = await deepspeakModel.stream(prompt);
  // for await (const chunk of stream) {
  //   const content = chunk.content as string;
  //   fullResponse += content;
  //   state.streamCallback?.({
  //     type: "think",
  //     node: "inspector",
  //     data: { content },
  //   });
  // }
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
  ////console.log("inspector_feedback", fullResponse);
  return { inspector_feedback: fullResponse };
};

const shouldContinueToManager = (
  state: typeof GraphState.State,
): "manager" | "executor" => {
  try {
    ////console.log("这里是分发者", state.inspector_feedback);
    let feedbackStr = (state.inspector_feedback || "")
      .replace(/```json\s*/g, "")
      .replace(/```\s*/g, "")
      .trim();
    state.streamCallback?.({
      type: "think",
      node: "manager",
      data: { content: "\n 开始调用分发者 \n" },
    });
    const feedback = JSON.parse(feedbackStr);
    return feedback.pass === true ? "manager" : "executor";
  } catch (error) {
    return "executor";
  }
};

// 资深管家总结
const callManagerNode = async (state: typeof GraphState.State) => {
  const prompt = generateWhatToDoManagerPrompt({
    history: JSON.stringify(state.history_context),
    final_content: state.executor_response,
    currentTime: state.current_time,
  });

  let fullResponse = "";
  // const stream = await deepspeakModel.stream(prompt);
  // for await (const chunk of stream) {
  //   const content = chunk.content as string;
  //   fullResponse += content;
  //   state.streamCallback?.({
  //     type: "response",
  //     node: "manager",
  //     data: { content },
  //   });
  // }
  state.streamCallback?.({
    type: "think",
    node: "manager",
    data: { content: "\n 开始调用资深管家 \n" },
  });
  const res = await gptMedel({
    promote: prompt.systemPrompt,
    messages: [{ role: "user", content: prompt.humanPrompt }],
    language: "zh-CN",
  });
  for await (const delta of res.fullStream as any) {
    if (!delta.text) continue;
    if (delta.type === "text-delta") {
      fullResponse += delta.text;
      state.streamCallback?.({
        type: "response",
        node: "manager",
        data: { content: delta.text },
      });
    } else
      state.streamCallback?.({
        type: "think",
        node: "manager",
        data: { content: delta.text },
      });
  }
  ////console.log("manager_response", fullResponse);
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
  .addNode("executor", callExecutorNode)
  .addNode("inspector", callInspectorNode)
  .addNode("manager", callManagerNode)
  .addEdge(START, "get_time") //获取当前时间
  .addEdge("get_time", "prepare_context") //获取历史对话上下文及读取用户数据库待办事项
  .addEdge("prepare_context", "executor") //执行者分析任务
  .addEdge("executor", "inspector") //检查者检查是否有错误
  .addConditionalEdges("inspector", shouldContinueToManager, {
    manager: "manager", //判断检查者是否给予任务通过，如果通过则进入管家总结，否则返回执行者修改
    executor: "executor", //判断检查者是否给予任务通过，如果通过则进入管家总结，否则返回执行者修改
  })
  .addEdge("manager", END); //判断检查者是否给予任务通过，如果通过则进入管家总结后结束

const app = workflow.compile();

// --- 导出流式函数 ---
export const runWhatToDoStream = async function* (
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
