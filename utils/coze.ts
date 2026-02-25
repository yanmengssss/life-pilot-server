import { randomUUID } from "crypto";
import { ChatHistory } from "../DB/mongo";
import { prisma } from "../DB/mysql";

export const baseURL = "https://api.coze.cn";

// Workflow Chat API 配置
const workflow_id = "7604034298467434550";
const token =
  "pat_5RyVG0jN5Rdydvm61XXa8xM6ciWCjwhjKJSpUhnR13gJ8klb92H6x8X6rUTbQ11W";

export interface MessageType {
  question?: string;
  content_type: string;
  role: string;
  type: string;
  message_id?: string;
  think?: string;
  answer?: string;
  audio_url?: string;
  duration?: number;
}

export interface ChatItemType extends MessageType {
  user_id: string;
  chat_id: string;
}
/**
 * 生成 Workflow Chat API 请求数据（流式对话）
 * @param user_id 用户ID
 * @param context 用户输入内容
 * @param conversation_name 对话名称（默认为 "Default"）
 * @returns 请求配置对象
 */
export const generateRequestData = ({
  user_id,
  context,
  conversation_name,
  history,
}: {
  user_id: string;
  context: string;
  conversation_name: string;
  history: MessageType[];
}) => {
  const data = JSON.stringify({
    workflow_id: workflow_id,
    stream: true, // 启用流式传输
    parameters: {
      CONVERSATION_NAME: conversation_name,
      USER_INPUT: context,
      userID: user_id,
    },
    additional_messages: [
      ...history,
      {
        content: context,
        content_type: "text",
        role: "user",
        type: "question",
      },
    ],
  });

  return {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: data,
  };
};

export const getHistory = async (user_id: string, chat_id: string) => {
  const history = await ChatHistory.find({
    user_id: user_id,
    chat_id: chat_id,
  })
    .sort({ createdAt: -1 })
    .limit(10);

  return history.map((item: any) => {
    return {
      content: item.question || item.answer || "",
      content_type: item.content_type || "",
      role: item.role || "",
      type: item.type || "",
      audio_url: item.audio_url || "",
      duration: item.duration || 0,
    };
  });
};

export const saveHistory = async ({
  user_id,
  chat_id,
  question,
  role,
  content_type,
  type,
  message_id,
  think,
  answer,
  audio_url,
  duration,
}: ChatItemType) => {
  return await ChatHistory.create({
    user_id: user_id,
    question: question,
    answer: answer,
    chat_id: chat_id,
    role: role,
    content_type: content_type,
    type: type,
    think: think,
    message_id: message_id,
    audio_url: audio_url,
    duration: duration,
  });
};

export const createChatHistory = async (
  user_id: string,
  context: string,
  chatId: string,
) => {
  const chat = await prisma.chatHistory.create({
    data: {
      id: randomUUID(),
      userID: user_id,
      chatId: chatId,
      title: context,
    },
  });
  return chat;
};
