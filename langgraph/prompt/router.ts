type RouterPromptParams = {
  userQuery: string;
};

export const generateWorkflowRouterPrompt = ({ userQuery }: RouterPromptParams) => {
  return `
你是一个路由器，负责根据用户意图选择应该调用的工作流。

可选工作流:
- "build_todo": 用户想要新增/记录/拆解待办、把自然语言转换为任务清单。
- "what_to_do": 用户想要查询/梳理/安排现有任务、问“我现在做什么”、优先级建议、状态汇总。
- "rag": 其他不匹配上述两类的普通问答，优先尝试知识库检索。

判断标准:
- 只要包含“添加/记录/新建/安排一个任务/帮我记下/待办/todo/拆解/创建提醒”等动词，选 build_todo。
- 如果是询问“今天/现在/接下来/我该做什么/有哪些任务/优先处理什么/看看安排/进度如何/有哪些逾期”等，选 what_to_do。
- 如无法确定，默认 rag。

输入:
${userQuery}

请只输出 JSON：
{
  "workflow": "build_todo" | "what_to_do" | "rag",
  "confidence": number,
  "reason": "string"
}
`;
};

