import "dotenv/config";
import { ChatOpenAI } from "@langchain/openai";

export const deepspeakModel = new ChatOpenAI({
    model: "deepseek-reasoner",
    apiKey: process.env.DEEPSEEK_API_KEY,
    configuration: {
        baseURL: "https://api.deepseek.com"
    },
    streaming: true,
});