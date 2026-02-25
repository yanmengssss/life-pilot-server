import "dotenv/config";
import { streamText } from "ai";
import type { ModelMessage } from "ai";
import {
  BaseMessage,
  HumanMessage,
  SystemMessage,
} from "@langchain/core/messages";
import { createOpenAI } from "@ai-sdk/openai";
import { createDeepSeek } from "@ai-sdk/deepseek";
import { mcpClient, amapMcpClient, xhsMcpClient } from "../../utils/mcp";
import { ChatOpenAI } from "@langchain/openai";
import { createReactAgent } from "@langchain/langgraph/prebuilt";
import { tool } from "@langchain/core/tools";

const deepseekCustom = createDeepSeek({
  baseURL: "https://api.deepseek.com",
  apiKey: "sk-73ee17f35f944ffc8c6563e78aa64d92",
});

export async function deepspeakModel(
  prompt: string,
  options?: { useTools?: boolean },
) {
  let tools: any = undefined;
  if (options?.useTools) {
    const mcpTools = await mcpClient.getTools();
    const amapTools = await amapMcpClient.getTools();
    const xhsTools = await xhsMcpClient.getTools();
    tools = { ...mcpTools, ...amapTools, ...xhsTools };
  }
  return streamText({
    model: deepseekCustom("deepseek-reasoner"),
    prompt: prompt,
    ...(tools ? { tools: tools as any } : {}),
    maxSteps: 10,
    providerOptions: {
      deepseek: {
        includeThoughts: true,
      },
    },
  } as any);
}

const gptCustom = createOpenAI({
  baseURL: process.env.GPTModelBaseUrl,
  apiKey: process.env.GPTAPIKEY,
});

type MessageLike = BaseMessage | { role: string; content: string };

const toModelMessage = (message: MessageLike): ModelMessage => {
  if (BaseMessage.isInstance(message)) {
    const type = message.type ?? message._getType?.();
    if (type === "system")
      return { role: "system", content: message.text ?? "" };
    if (type === "human") return { role: "user", content: message.text ?? "" };
    if (type === "ai")
      return { role: "assistant", content: message.text ?? "" };
    return { role: "assistant", content: message.text ?? "" };
  }
  if (message.role === "system")
    return { role: "system", content: message.content };
  if (message.role === "user")
    return { role: "user", content: message.content };
  if (message.role === "assistant")
    return { role: "assistant", content: message.content };
  return { role: "assistant", content: message.content };
};

export async function gptMedel(state: {
  messages: MessageLike[];
  language: string;
  promote: string;
  useTools?: boolean;
}) {
  const modelName = "gpt-4o-mini";

  if (!state.useTools) {
    const model = gptCustom.chat(modelName);
    const rawMessages = [
      new SystemMessage(state.promote),
      ...state.messages,
      new HumanMessage(`[Language]:${state.language}`),
    ];
    return streamText({
      model,
      messages: rawMessages.map(toModelMessage),
    });
  }

  // Use LangChain ChatOpenAI for tools (bypassing Vercel AI SDK strict checks)
  const chatModel = new ChatOpenAI({
    modelName,
    configuration: {
      baseURL: process.env.GPTModelBaseUrl,
      apiKey: process.env.GPTAPIKEY,
    },
  });

  const mcpTools = await mcpClient.getTools();
  const amapTools = await amapMcpClient.getTools();
  const xhsTools = await xhsMcpClient.getTools();
  const allToolsRaw = { ...mcpTools, ...amapTools, ...xhsTools };

  const lcTools = Object.entries(allToolsRaw).map(
    ([name, t]: [string, any]) => {
      return tool(
        async (args) => {
          const res = await t.execute(args);
          return JSON.stringify(res);
        },
        {
          name,
          description: t.description || name,
          schema: t.parameters,
        },
      );
    },
  );

  const agent = createReactAgent({ llm: chatModel, tools: lcTools });

  const formattedMessages = [
    new SystemMessage(state.promote),
    ...state.messages.map((m) => {
      if (BaseMessage.isInstance(m)) return m;
      if (m.role === "user") return new HumanMessage(m.content);
      if (m.role === "assistant") return new HumanMessage(m.content); // Simplified
      return new HumanMessage(m.content);
    }),
    new HumanMessage(`[Language]:${state.language}`),
  ];

  // Async generator to mock Vercel's fullStream
  async function* generateStream() {
    const stream = await agent.streamEvents(
      { messages: formattedMessages },
      { version: "v2" },
    );
    for await (const event of stream) {
      if (event.event === "on_chat_model_stream") {
        const chunk = event.data?.chunk?.content;
        if (chunk) {
          yield { type: "text-delta", text: chunk };
        }
      } else if (event.event === "on_tool_start") {
        yield { type: "tool-call", toolName: event.name };
      } else if (event.event === "on_tool_end") {
        yield { type: "tool-result", toolName: event.name };
      }
    }
  }

  return { fullStream: generateStream() };
}
