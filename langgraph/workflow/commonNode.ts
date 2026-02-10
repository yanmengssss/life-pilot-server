import { prisma } from "../../DB/mysql";
import { getHistory } from "../../utils/coze";
import {
  BaseMessage,
  HumanMessage,
  trimMessages,
} from "@langchain/core/messages";
import dayjs from "dayjs";

// 1. 定义消息裁剪工具 (中间件)
export const trimmer = trimMessages({
  maxTokens: 10,
  strategy: "last",
  tokenCounter: (msgs) => msgs.length,
  includeSystem: true,
  startOn: "human",
});

// 获取当前时间节点
export const getCurrentTimeNode = async <
  T extends {
    streamCallback: ((data: any) => void) | undefined;
  },
>(
  state: T,
) => {
  const now = new Date();
  const dateStr = dayjs(now).format("YYYY年MM月DD日 HH:mm:ss");
  state.streamCallback?.({
    type: "think",
    node: "time",
    data: { content: "\n 当前时间为:" + dateStr + "\n" },
  });
  return { current_time: dateStr };
};

// 获取历史记录与任务数据
export const prepareContextNode = async <
  T extends {
    userID: string;
    chatID: string;
    userInput: string;
    streamCallback: ((data: any) => void) | undefined;
  },
>(
  state: T,
) => {
  // 调用你定义的外部获取历史接口
  const rawHistory = await getHistory(state.userID, state.chatID);

  // 结合当前用户输入进行裁剪处理
  const allMessages = [...rawHistory, new HumanMessage(state.userInput)];
  const trimmedHistory = await trimmer.invoke(allMessages as BaseMessage[]);
  // 获取数据库任务
  const tasks = await prisma.task.findMany({
    where: { userID: state.userID },
  });

  state.streamCallback?.({
    type: "think",
    node: "context",
    data: { content: `\n已加载历史记忆\n` },
  });

  return {
    history_context: JSON.stringify(trimmedHistory),
    db_tasks: JSON.stringify(
      tasks.map((task) => {
        return {
          ...task,
          endAt: dayjs(task.endAt).format("YYYY年MM月DD日 HH:mm:ss"),
        };
      }),
    ),
  };
};
