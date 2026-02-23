import "dotenv/config";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { streamText } from "ai";
import type { ModelMessage } from "ai";
import {
    BaseMessage,
    HumanMessage,
    SystemMessage,
} from "@langchain/core/messages";
import { createOpenAI } from "@ai-sdk/openai";
import { createDeepSeek } from "@ai-sdk/deepseek";
import { mcpClient } from "../../utils/mcp";

const deepseekCustom = createDeepSeek({
    baseURL: "https://api.deepseek.com",
    apiKey: "sk-73ee17f35f944ffc8c6563e78aa64d92",
});

export async function deepspeakModel(prompt: string, options?: { useTools?: boolean }) {
    let tools: any = undefined;
    if (options?.useTools) {
        tools = await mcpClient.getTools();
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

const googleCustom = createGoogleGenerativeAI({
    baseURL:
        "https://globalai.vip/v1beta/models/gemini-3-pro-preview-thinking:generateContent",
    apiKey: "sk-sxGoYGdDZL770la74J2MAH2dPCOIxCVJTClwB5xUKXRQV97K",
});

export async function geminiModel(prompt: string) {
    return streamText({
        model: googleCustom("gemini-3-pro-preview-thinking"), // 使用你指定的模型 ID
        prompt: prompt,
        providerOptions: {
            thinking: {
                includeThoughts: true, // 必须确保这个为 true
            },
        },
    });
}
//
const openaiCustom = createOpenAI({
    baseURL: "https://globalai.vip/v1",
    apiKey: "sk-sxGoYGdDZL770la74J2MAH2dPCOIxCVJTClwB5xUKXRQV97K",
});

export async function openaiModel(prompt: string) {
    return streamText({
        model: openaiCustom("gpt-4-32k"),
        prompt: prompt,
        providerOptions: {
            openai: {
                reasoningSummary: "detailed", // 'auto' for condensed or 'detailed' for comprehensive
            },
        },
    });
}


const gptCustom = createOpenAI({
    baseURL: process.env.ModelBaseUrl,
    apiKey: process.env.ModelApiKey,
});

type MessageLike = BaseMessage | { role: string; content: string };

const toModelMessage = (message: MessageLike): ModelMessage => {
    if (BaseMessage.isInstance(message)) {
        const type = message.type ?? message._getType?.();
        if (type === "system") return { role: "system", content: message.text ?? "" };
        if (type === "human") return { role: "user", content: message.text ?? "" };
        if (type === "ai") return { role: "assistant", content: message.text ?? "" };
        return { role: "assistant", content: message.text ?? "" };
    }
    if (message.role === "system") return { role: "system", content: message.content };
    if (message.role === "user") return { role: "user", content: message.content };
    if (message.role === "assistant") return { role: "assistant", content: message.content };
    return { role: "assistant", content: message.content };
};

export async function gptMedel(state: {
    messages: MessageLike[];
    language: string;
    promote: string;
}) {
    const modelName = process.env.ModelName || "gpt-4o-mini";
    const model = gptCustom.chat(modelName);
    const rawMessages = [
        new SystemMessage(state.promote),
        ...state.messages,
        new HumanMessage(`[Language]:${state.language}`),
    ];
    const messages = rawMessages.map(toModelMessage);
    return streamText({
        model,
        messages,
    });
}
