# LifePilotServer — AI 后端服务架构说明


> **生产域名**：`server.lifepilot.website:5000`  
> **技术栈**：Express 5 · LangGraph · LangChain · MCP SDK · TypeScript  
> **部署方式**：Jenkins + Docker (`tsx app.ts`)

---

## 一、项目定位

LifePilotServer 是整个项目的 **AI 智能核心**，承载：
- 基于 LangGraph 的多 Workflow Agent（意图路由、任务规划、出行规划、RAG 问答）
- SSE 流式对话接口（Server-Sent Events）
- TTS 语音合成代理
- OSS 文件操作代理
- 定时任务调度（任务提醒）
- 通过 MCP 协议调用 LifePilot_mcp 写任务数据

---

## 二、API 接口列表

| 路由 | 方法 | 功能 |
|------|------|------|
| `/chat` | POST | 主对话接口（SSE 流式返回） |
| `/chat/judgment` | POST | 人在回路确认（accept/reject） |
| `/tts/stream` | POST | TTS 语音合成代理 |
| `/oss/upload-token` | GET | 获取七牛云上传 Token |
| `/health` | GET | 健康检查 |

---

## 三、LangGraph Agent 总体架构

所有对话请求经顶层 **Router 节点**进行意图识别，路由到 5 条 Workflow 之一：

```mermaid
graph LR
    Input([用户输入]) --> Router["🧭 Router\n意图识别\n( GPT JSON 输出 )"]
    Router -->|build_todo| BT["📋 build_todo\n新建任务规划\n执行者+检查者+用户确认"]
    Router -->|what_to_do| WT["🔄 what_to_do\n任务操作管理\n执行者+检查者+管家"]
    Router -->|trivel| TV["✈️ trivel\n出行规划\nReAct Agent"]
    Router -->|howToGo| HG["🗺️ howToGo\n路线查询\nReAct Agent"]
    Router -->|rag / fallback| RAG["📚 rag\n知识库检索\n+DeepSeek 兜底"]
```

### 公共前置节点（每条 Workflow 均执行）

1. **`get_time`** — 获取当前时间注入 Prompt（时区感知）
2. **`prepare_context`** — 拉取 MongoDB 对话历史 + MySQL 任务列表

---

## 四、Workflow 详解

### 4.1 build_todo — 新建任务规划

**三角色 + 人在回路（Human-in-the-Loop）模式：**

```mermaid
graph TD
    Start([START]) --> get_time --> prepare_context --> executor
    executor["🛠️ 执行者\n生成 tips + list JSON"]
    inspector["🔍 检查者\n返回 {pass, reason}"]
    formatter["📐 formatter\n格式化为 Markdown"]
    user_judgment["⏸️ user_judgment\ninterrupt() 等待确认"]
    save_to_mcp["💾 save_to_mcp\nMCP create_task → MySQL"]

    executor --> inspector
    inspector -->|pass=false| executor
    inspector -->|pass=true| formatter
    formatter --> user_judgment
    user_judgment -->|reject| executor
    user_judgment -->|accept| save_to_mcp
    save_to_mcp -->|type:refresh| End([END])
```

### 4.2 what_to_do — 任务操作管理

三角色协作（执行者 + 检查者 + 管家），纯分析与建议，不写数据库。

### 4.3 trivel & howToGo — ReAct 出行规划

单一 `planner` 节点，自主调用**高德地图 MCP** 和**小红书 MCP** 进行多跳推理：

```mermaid
graph TD
    planner["🤖 planner（ReAct Agent）\nLLM + useTools=true"]
    planner -->|tool-call| AmapMCP["🗺️ 高德地图 MCP\n路线规划 / 地点搜索"]
    planner -->|tool-call| XhsMCP["📖 小红书 MCP\n旅游攻略 / 内容搜索"]
    AmapMCP -->|tool-result| planner
    XhsMCP -->|tool-result| planner
    planner --> End([END])
```

| MCP 工具 | 用途 | 接入 Workflow |
|---------|------|--------------|
| 高德地图 MCP | 路线规划、地点搜索 | `trivel` / `howToGo` |
| 小红书 MCP | 旅游攻略、目的地内容搜索 | `trivel` |

### 4.4 rag — 知识库问答

调用 `yanmengsClient.chat.ask()` 向 ai-server 检索 Weaviate，未命中时 fallback 到 DeepSeek LLM。

---

## 五、MCP Client 配置

LifePilotServer 内置两类 MCP Client：

| MCP Client | 连接目标 | 传输协议 |
|-----------|---------|---------|
| `LifePilot_mcp Client` | `mcp.lifepilot.website:7000/mcp` | Streamable HTTP |
| `高德地图 MCP Client` | 高德官方 MCP 端点 | HTTP/SSE |
| `小红书 MCP Client` | 小红书 MCP 端点 | HTTP/SSE |

---

## 六、SSE 流式事件协议

| type | 含义 | 前端行为 |
|------|------|---------|
| `id` | 新对话的 chat_id + message_id | 存储会话 ID |
| `think` | 节点推理过程 | 显示"思考中..." |
| `response` | 最终回复内容（流式追加） | 渲染 Markdown |
| `confirm` | 暂停等待用户确认 | 展示 Accept/Reject |
| `thread_id` | checkpoint ID | 存储供 resume 使用 |
| `refresh` | 通知刷新任务列表 | 重新拉取任务 |
| `done` | 流结束 | 关闭 SSE 连接 |

---

## 七、数据存储

| 数据库 | 用途 | 客户端 |
|--------|------|--------|
| MySQL | 用户任务数据（通过 MCP 写入） | Prisma |
| MongoDB | 对话历史存储 | Mongoose |
| Redis | 会话缓存、限流 | ioredis |

---

## 八、部署信息

| 项目 | 命令 | 端口 | 域名 |
|------|------|------|------|
| LifePilotServer | `tsx app.ts` | 5000 | `server.lifepilot.website` |

- **CI/CD**：Jenkins Pipeline → Docker 镜像构建推送
- **容器**：Docker + Nginx 反向代理
