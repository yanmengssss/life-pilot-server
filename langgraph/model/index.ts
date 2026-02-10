import "dotenv/config";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { streamText } from "ai";
import { createOpenAI } from "@ai-sdk/openai";
import { createDeepSeek } from "@ai-sdk/deepseek";

const deepseekCustom = createDeepSeek({
  baseURL: "https://api.deepseek.com",
  apiKey: "sk-73ee17f35f944ffc8c6563e78aa64d92",
});

export async function deepspeakModel(prompt: string) {
  return streamText({
    model: deepseekCustom("deepseek-reasoner"),
    prompt: prompt,
    providerOptions: {
      deepseek: {
        includeThoughts: true,
      },
    },
  });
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
