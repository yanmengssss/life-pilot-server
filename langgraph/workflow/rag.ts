import { StateGraph, START, END, Annotation } from "@langchain/langgraph";
import axios from "axios";
import { deepspeakModel } from "../model";

const GraphState = Annotation.Root({
  chatID: Annotation<string>,
  userID: Annotation<string>,
  userInput: Annotation<string>,
  rag_answer: Annotation<string>,
  streamCallback: Annotation<((data: any) => void) | undefined>,
});

const callRagNode = async (state: typeof GraphState.State) => {
  state.streamCallback?.({
    type: "think",
    node: "rag",
    data: { content: "开始检索知识库" },
  });

  const ragUrl = process.env.RAG_API_URL as string
  let ragAnswer = "";
  try {
    const res = await axios.post(
      ragUrl,
      {
        user_id: state.userID,
        query: state.userInput,
        top_k: 3,
      },
      { timeout: 15000 },
    );
    ragAnswer = res?.data?.answer || "";
  } catch {
    ragAnswer = "";
  }

  const noContext = !ragAnswer || ragAnswer.includes("没有找到");
  if (!noContext) {
    state.streamCallback?.({
      type: "response",
      node: "rag",
      data: { content: ragAnswer },
    });
    return { rag_answer: ragAnswer };
  }

  state.streamCallback?.({
    type: "think",
    node: "rag",
    data: { content: "知识库未命中，转为普通回答" },
  });

  const prompt = `你是一个专业助理，请直接回答用户问题。\n用户问题：${state.userInput}`;
  const res = await deepspeakModel(prompt);
  let fullResponse = "";
  for await (const delta of res.fullStream as any) {
    if (!delta?.text) continue;
    if (delta.type === "text-delta") {
      fullResponse += delta.text;
      state.streamCallback?.({
        type: "response",
        node: "rag_fallback",
        data: { content: delta.text },
      });
    } else {
      state.streamCallback?.({
        type: "think",
        node: "rag_fallback",
        data: { content: delta.text },
      });
    }
  }
  return { rag_answer: fullResponse };
};

const workflow = new StateGraph(GraphState)
  .addNode("rag", callRagNode)
  .addEdge(START, "rag")
  .addEdge("rag", END);

const app = workflow.compile();

export const runRagStream = async function* (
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
      rag_answer: "",
      streamCallback,
    })
    .then(() => {
      isDone = true;
      if (resolveQueue) resolveQueue(null);
    })
    .catch(() => {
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
