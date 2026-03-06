# LifePilotServer — AI 后端服务

> **域名**：[server.lifepilot.website](https://server.lifepilot.website)（端口 5000）  
> **技术栈**：Express 5 · LangGraph · LangChain · MCP SDK · TypeScript  
> **部署方式**：Jenkins + Docker

## 项目简介

LifePilotServer 是整个系统的 **AI 智能核心**，基于 Express 5 构建，内嵌 LangGraph 多 Workflow Agent，承载自然语言对话、任务规划、出行搜索、知识库问答等完整 AI 能力，并通过 SSE（Server-Sent Events）向前端提供实时流式响应。

---

## API 接口

| 路由 | 方法 | 功能 |
|------|------|------|
| `/chat` | POST | 主对话接口（SSE 流式返回） |
| `/chat/judgment` | POST | 人在回路确认（accept / reject） |
| `/tts/stream` | POST | TTS 语音合成代理 |
| `/oss/upload-token` | GET | 获取七牛云上传 Token |
| `/health` | GET | 健康检查 |

---

## LangGraph Agent 架构

所有对话请求经顶层 **Router 节点**进行意图识别，路由到 5 条 Workflow 之一：

```
用户输入 → Router（意图识别）
              ├── build_todo    # 新建任务规划（执行者 + 检查者 + 用户确认 + MCP）
              ├── what_to_do   # 任务操作管理（执行者 + 检查者 + 管家）
              ├── trivel       # 出行规划（ReAct Agent）
              ├── howToGo      # 路线查询（ReAct Agent）
              └── rag          # 知识库检索 + GPT-4o 兜底
```

**公共前置节点**（每条 Workflow 均执行）：
1. `get_time` — 获取当前时间注入 Prompt（时区感知）
2. `prepare_context` — 拉取 MongoDB 对话历史 + MySQL 任务列表

### build_todo — 新建任务规划

三角色 + 人在回路（Human-in-the-Loop）模式：

| 节点 | 角色 | 说明 |
|------|------|------|
| `executor` | 执行者 | 分析需求，生成 tips + list JSON |
| `inspector` | 检查者 | 验证输出质量，不通过则驱动重生成 |
| `formatter` | 格式化器 | 将结构化 JSON 转为 Markdown 展示 |
| `user_judgment` | — | 调用 `interrupt()` 等待用户 accept/reject |
| `save_to_mcp` | — | 用户确认后，通过 MCP 协议批量写入 MySQL |

### trivel & howToGo — ReAct 出行规划

单一 `planner` 节点，LLM 自主决策工具调用，支持多跳推理：

| MCP 工具 | 用途 |
|---------|------|
| 高德地图 MCP | 路线规划、地点搜索、导航信息 |
| 小红书 MCP | 旅游攻略、目的地内容检索 |

---

## SSE 流式事件协议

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

## 数据存储

| 数据库 | 用途 | 客户端 |
|--------|------|--------|
| MySQL | 用户任务数据（经 MCP 写入） | Prisma |
| MongoDB | 对话历史存储 | Mongoose |
| Redis | 会话缓存、限流 | ioredis |

---

## 快速开始

### 本地开发启动

```bash
# 1. 安装依赖
pnpm install

# 2. 配置环境变量
cp .env.example .env
# 编辑 .env，填写必要配置项

# 3. 开发启动（tsx watch，自动重载）
pnpm dev
```

### 生产启动

```bash
# 直接运行（端口 5000）
tsx app.ts
```

**关键环境变量：**

| 变量名 | 说明 |
|--------|------|
| `OPENAI_API_KEY` | GPT-4o API Key |
| `DEEPSEEK_API_KEY` | DeepSeek API Key（用于路由意图识别） |
| `DATABASE_URL` | MySQL 连接串 |
| `MONGODB_URI` | MongoDB 连接串 |
| `REDIS_URL` | Redis 连接串 |
| `MCP_SERVER_URL` | LifePilot_mcp 地址 |

---

## Docker 启动

### 方式一：直接 Docker 构建运行

```bash
# 1. 构建镜像
docker build -t lifepilot-server .

# 2. 运行容器（端口 5000）
docker run -d \
  --name lifepilot-server \
  -p 5000:5000 \
  -e OPENAI_API_KEY="sk-..." \
  -e DEEPSEEK_API_KEY="sk-..." \
  -e DATABASE_URL="mysql://user:pass@host:3306/db" \
  -e MONGODB_URI="mongodb://..." \
  -e REDIS_URL="redis://..." \
  -e MCP_SERVER_URL="https://mcp.lifepilot.website" \
  lifepilot-server
```

### 方式二：Jenkins + Docker 自动化部署（生产环境）

```bash
# Jenkins Pipeline 自动触发：
# 1. 拉取代码 → 构建 Docker 镜像（node:22-alpine）
# 2. 推送镜像到 Registry
# 3. 远程服务器拉取并重启容器
# 容器内运行：pnpm start（端口 5000）
# 域名：server.lifepilot.website
```

- **暴露端口**：`5000`
- **域名**：[server.lifepilot.website](https://server.lifepilot.website)
