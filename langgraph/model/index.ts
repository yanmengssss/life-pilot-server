import "dotenv/config";
import { ChatOpenAI } from "@langchain/openai";
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { streamText } from 'ai';
import { createAnthropic } from '@ai-sdk/anthropic';
import { createOpenAI, openai } from '@ai-sdk/openai';

export const deepspeakModel = new ChatOpenAI({
    model: "deepseek-reasoner",
    apiKey: process.env.DEEPSEEK_API_KEY,
    configuration: {
        baseURL: "https://api.deepseek.com"
    },
    streaming: true,
});

const googleCustom = createGoogleGenerativeAI({
    baseURL: 'https://api.aifuwu.icu/v1beta/models/gemini-3-flash-preview:generateContent',
    apiKey: "sk-qqZyZomdVpWor5y3F8wX8bXSAA4I6J5xt5aLLUAjYOs0TT1H",
});

export async function geminiModel(prompt: string) {
    return streamText({
        model: googleCustom('gemini-3-flash-preview'), // 使用你指定的模型 ID
        prompt: prompt,
        providerOptions: {
            thinking: {
                includeThoughts: true // 必须确保这个为 true
            }
        }
    });
}

const openaiCustom = createOpenAI({
    baseURL: 'https://api.aifuwu.icu/v1/chat/completions',
    apiKey: "sk-qqZyZomdVpWor5y3F8wX8bXSAA4I6J5xt5aLLUAjYOs0TT1HH",
});

export async function openaiModel(prompt: string) {
    return streamText({
        model: openaiCustom('gpt-oss-120b-medium'),
        prompt: prompt,
        providerOptions: {
            openai: {
                reasoningSummary: 'detailed', // 'auto' for condensed or 'detailed' for comprehensive
            },
        },
    });
}
