import { StateGraph, START, END, Annotation } from "@langchain/langgraph";
import {
  BaseMessage,
  HumanMessage,
  trimMessages,
} from "@langchain/core/messages";
import { prisma } from "../DB/mysql";
import { deepspeakModel, geminiModel } from "./model";
import {
  generateExecutorPrompt,
  generateInspectorPrompt,
  generateManagerPrompt,
} from "./prompt";
import { Task } from "../prisma-mysql-client";
import { getHistory } from "../utils/coze";

// 1. 定义消息裁剪工具 (中间件)
const trimmer = trimMessages({
  maxTokens: 10,
  strategy: "last",
  tokenCounter: (msgs) => msgs.length,
  includeSystem: true,
  startOn: "human",
});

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

// 获取当前时间节点
const getCurrentTimeNode = async (state: typeof GraphState.State) => {
  const now = new Date();
  const dateStr = `${now.getFullYear()}年${now.getMonth() + 1}月${now.getDate()}日 ${now.getHours()}:${now.getMinutes()}:${now.getSeconds()}`;
  state.streamCallback?.({
    type: "think",
    node: "time",
    data: { content: "当前时间为:" + dateStr + "\n" },
  });
  return { current_time: dateStr };
};

// 获取历史记录与任务数据
const prepareContextNode = async (state: typeof GraphState.State) => {
  // 调用你定义的外部获取历史接口
  const rawHistory = await getHistory(state.userID, state.chatID);

  // 结合当前用户输入进行裁剪处理
  const allMessages = [...rawHistory, new HumanMessage(state.userInput)];
  const trimmedHistory = await trimmer.invoke(allMessages);
  console.log("trimmedHistory", JSON.stringify(trimmedHistory));
  console.log("rawHistory", JSON.stringify(rawHistory));
  // 获取数据库任务
  const tasks = await prisma.task.findMany({
    where: { userID: state.userID },
  });

  state.streamCallback?.({
    type: "think",
    node: "context",
    data: { content: `已加载历史记忆\n` },
  });

  return {
    history_context: trimmedHistory,
    db_tasks: tasks,
  };
};

export const test = async () => {
  const res = await geminiModel("请先在思考过程中计算 12345 * 67890 的结果，然后再回答。")
  for await (const delta of res.fullStream) {
    console.log(delta)
  }
}



// 执行者节点
const callExecutorNode = async (state: typeof GraphState.State) => {
  const prompt = generateExecutorPrompt({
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

  const res = await geminiModel(prompt)
  for await (const delta of res.textStream) {
    fullResponse += delta;
    state.streamCallback?.({
      type: "think",
      node: "executor",
      data: { content: delta },
    });
  }
  console.log("executor_response", fullResponse);
  // 此时不需要返回 messages 供 reducer 自动合并，因为你在外部保存
  return { executor_response: fullResponse };
};

// 检查者节点
const callInspectorNode = async (state: typeof GraphState.State) => {
  const prompt = generateInspectorPrompt({
    history: JSON.stringify(state.history_context),
    userQuery: state.userInput,
    currentTime: state.current_time,
    taskData: JSON.stringify(state.db_tasks),
    executorResponse: state.executor_response,
    historyFeedback: state.inspector_feedback,
  });

  let fullResponse = "";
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
  const res = await geminiModel(prompt)
  for await (const delta of res.textStream) {
    fullResponse += delta;
    state.streamCallback?.({
      type: "think",
      node: "inspector",
      data: { content: delta },
    });
  }
  console.log("inspector_feedback", fullResponse);
  return { inspector_feedback: fullResponse };
};

// 检查者决策逻辑
const shouldContinueToManager = (
  state: typeof GraphState.State,
): "manager" | "executor" => {
  try {
    let feedbackStr = (state.inspector_feedback || "")
      .replace(/```json\s*/g, "")
      .replace(/```\s*/g, "")
      .trim();
    const feedback = JSON.parse(feedbackStr);
    return feedback.pass === true ? "manager" : "executor";
  } catch (error) {
    return "executor";
  }
};

// 资深管家总结
const callManagerNode = async (state: typeof GraphState.State) => {
  const prompt = generateManagerPrompt({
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
  const res = await geminiModel(prompt)
  for await (const delta of res.textStream) {
    fullResponse += delta;
    state.streamCallback?.({
      type: "response",
      node: "manager",
      data: { content: delta },
    });
  }
  console.log("manager_response", fullResponse);
  return { manager_response: fullResponse };
};
// --- 构建工作流图 ---
const workflow = new StateGraph(GraphState)
  .addNode("get_time", getCurrentTimeNode)
  .addNode("prepare_context", prepareContextNode)
  .addNode("executor", callExecutorNode)
  .addNode("inspector", callInspectorNode)
  .addNode("manager", callManagerNode)
  .addEdge(START, "get_time")//获取当前时间
  .addEdge("get_time", "prepare_context")//获取历史对话上下文及读取用户数据库待办事项
  .addEdge("prepare_context", "executor")//执行者分析任务
  .addEdge("executor", "inspector")//检查者检查是否有错误
  .addConditionalEdges("inspector", shouldContinueToManager, {
    manager: "manager",//判断检查者是否给予任务通过，如果通过则进入管家总结，否则返回执行者修改
    executor: "executor",//判断检查者是否给予任务通过，如果通过则进入管家总结，否则返回执行者修改
  })
  .addEdge("manager", END);//判断检查者是否给予任务通过，如果通过则进入管家总结后结束

const app = workflow.compile();

// --- 导出流式函数 ---
export const runTaskAssistantStream = async function* (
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
