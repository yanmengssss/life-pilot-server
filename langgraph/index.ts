import { StateGraph, START, END, Annotation } from "@langchain/langgraph";
import { prisma } from "../DB/mysql";
import { deepspeakModel } from "./model/deepspeak";
import { generateExecutorPrompt, generateInspectorPrompt, generateManagerPrompt } from "./prompt";
import { Task } from "../prisma-mysql-client";

const GraphState = Annotation.Root({
    userID: Annotation<string>,//用户信息
    userInput: Annotation<string>,//用户输入
    current_time: Annotation<string>,//当前时间
    db_tasks: Annotation<Task[]>, // 查询任务进展
    inspector_feedback: Annotation<string>,//检查者打回原因
    executor_response: Annotation<string>,//执行者的回答
    manager_response: Annotation<string>,//资深管家的最终回答
    streamCallback: Annotation<((data: any) => void) | undefined>,//流式回调函数
});

// 获取当前时间节点
const getCurrentTimeNode = async (state: typeof GraphState.State) => {
    const now = new Date();
    const dateStr = `${now.getFullYear()}年${now.getMonth() + 1}月${now.getDate()}日 ${now.getHours()}:${now.getMinutes()}:${now.getSeconds()}`;
    state.streamCallback?.({
        type: "think",
        node: "time",
        data: {
            content: "当前时间为:" + dateStr + '\n'
        }
    });
    return { current_time: dateStr };
};

// 获取用户所有任务
const getTaskByMysqlNode = async (state: typeof GraphState.State) => {
    const tasks = await prisma.task.findMany({
        where: {
            userID: state.userID,
        },
    });
    state.streamCallback?.({
        type: "think",
        node: "tasks",
        data: {
            content: "获取任务数量为:" + tasks.length + '\n 接下来调用执行者 \n'
        }
    });
    return { db_tasks: tasks };
};

// 执行者
const callExecutorNode = async (state: typeof GraphState.State) => {
    const prompt = generateExecutorPrompt({
        userQuery: state.userInput,
        currentTime: state.current_time,
        taskData: JSON.stringify(state.db_tasks),
        lastResponse: state.executor_response,
        inspectorFeedback: state.inspector_feedback
    })
    let fullResponse = "";

    const stream = await deepspeakModel.stream(prompt);
    for await (const chunk of stream) {
        const content = chunk.content;
        fullResponse += content;

        // 实时发送流式数据
        if (state.streamCallback && content) {
            state.streamCallback({
                type: "think",
                node: "executor",
                data: { content }
            });
        }
    }
    state.streamCallback?.({
        type: "think",
        node: "executor",
        data: {
            content: " \n 接下来调用检查者 \n"
        }
    });
    return { executor_response: fullResponse };
}

// 检查者
const callInspectorNode = async (state: typeof GraphState.State) => {
    const prompt = generateInspectorPrompt({
        userQuery: state.userInput,
        currentTime: state.current_time,
        taskData: JSON.stringify(state.db_tasks),
        executorResponse: state.executor_response,
        historyFeedback: state.inspector_feedback
    })
    let fullResponse = "";

    const stream = await deepspeakModel.stream(prompt);
    for await (const chunk of stream) {
        const content = chunk.content;
        fullResponse += content;

        // 实时发送流式数据
        if (state.streamCallback && content) {
            state.streamCallback({
                type: "think",
                node: "inspector",
                data: { content }
            });
        }
    }

    return { inspector_feedback: fullResponse };
}

// 检查者判断逻辑：决定是否通过
const shouldContinueToManager = (state: typeof GraphState.State): "manager" | "executor" => {
    try {
        // 清除可能的 markdown 代码块标记
        let feedbackStr = state.inspector_feedback || "";

        // 移除 ```json 和 ``` 标记
        feedbackStr = feedbackStr.replace(/```json\s*/g, '').replace(/```\s*/g, '').trim();

        // 尝试解析检查者的反馈，期望是 JSON 格式
        const feedback = JSON.parse(feedbackStr);

        // 如果检查通过，进入资深管家节点
        if (feedback.pass === true) {
            state.streamCallback?.({
                type: "think",
                node: "inspector",
                data: {
                    content: " \n 接下来调用资深管家 \n"
                }
            });
            return "manager";
        }
        state.streamCallback?.({
            type: "think",
            node: "inspector",
            data: {
                content: " \n 接下来调用执行者重新执行 \n"
            }
        });
        // 如果检查不通过，返回执行者重新执行
        return "executor";
    } catch (error) {
        // 如果解析失败，默认返回执行者重试
        console.error("检查者反馈格式错误:", error);
        return "executor";
    }
};

// 资深管家总结
const callManagerNode = async (state: typeof GraphState.State) => {
    const prompt = generateManagerPrompt({
        final_content: state.executor_response,
        currentTime: state.current_time
    })
    let fullResponse = "";

    const stream = await deepspeakModel.stream(prompt);
    for await (const chunk of stream) {
        const content = chunk.content;
        fullResponse += content;

        // 实时发送流式数据
        if (state.streamCallback && content) {
            state.streamCallback({
                type: "response",
                node: "manager",
                data: { content }
            });
        }
    }

    return { manager_response: fullResponse };
}

// 构建工作流图
const workflow = new StateGraph(GraphState)
    // 添加所有节点
    .addNode("get_time", getCurrentTimeNode)
    .addNode("get_tasks", getTaskByMysqlNode)
    .addNode("executor", callExecutorNode)
    .addNode("inspector", callInspectorNode)
    .addNode("manager", callManagerNode)

    // 定义链路流程
    .addEdge(START, "get_time")           // 开始 -> 获取时间
    .addEdge("get_time", "get_tasks")     // 获取时间 -> 获取任务
    .addEdge("get_tasks", "executor")     // 获取任务 -> 执行者
    .addEdge("executor", "inspector")     // 执行者 -> 检查者

    // 检查者的条件分支：通过->管家，不通过->执行者（形成循环）
    .addConditionalEdges(
        "inspector",
        shouldContinueToManager,
        {
            "manager": "manager",      // 检查通过，调用资深管家
            "executor": "executor"     // 检查不通过，返回执行者重新生成
        }
    )

    .addEdge("manager", END);            // 资深管家 -> 结束

// 编译工作流
const app = workflow.compile();

// 导出主函数（非流式）
export const runTaskAssistant = async (userID: string, userInput: string) => {
    const result = await app.invoke({
        userID,
        userInput,
        current_time: "",
        db_tasks: [],
        inspector_feedback: "",
        executor_response: "",
        manager_response: "",
        streamCallback: undefined
    });

    return result.manager_response;
};

// 流式返回函数，返回每个节点的思考过程
export const runTaskAssistantStream = async function* (userID: string, userInput: string) {
    // 创建一个队列来存储流式数据
    const chunkQueue: any[] = [];
    let resolveQueue: ((value: any) => void) | null = null;
    let isDone = false;

    // 回调函数：接收来自节点的流式数据
    const streamCallback = (data: any) => {
        if (resolveQueue) {
            resolveQueue(data);
            resolveQueue = null;
        } else {
            chunkQueue.push(data);
        }
    };

    // 启动工作流（在后台运行）
    const workflowPromise = app.invoke({
        userID,
        userInput,
        current_time: "",
        db_tasks: [],
        inspector_feedback: "",
        executor_response: "",
        manager_response: "",
        streamCallback
    }).then(() => {
        isDone = true;
        if (resolveQueue) {
            resolveQueue(null);
            resolveQueue = null;
        }
    });

    // 从队列中读取并 yield 数据
    while (!isDone || chunkQueue.length > 0) {
        if (chunkQueue.length > 0) {
            const data = chunkQueue.shift();
            yield data;
        } else if (!isDone) {
            // 等待新数据
            const data = await new Promise<any>((resolve) => {
                resolveQueue = resolve;
            });
            if (data) {
                yield data;
            }
        }
    }

    // 等待工作流完成
    await workflowPromise;
};