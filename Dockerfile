FROM node:22-alpine AS base
# 1. 环境准备
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable
WORKDIR /app

# 2. 安装依赖
FROM base AS deps
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile

# 3. 运行阶段
FROM base AS runner
WORKDIR /app

# 【新增 1：安装 Puppeteer 在 Alpine 下运行必需的系统依赖 (Chromium 和相关字体/库)】
RUN apk update && apk add --no-cache \
    chromium \
    nss \
    freetype \
    harfbuzz \
    ca-certificates \
    ttf-freefont

# 【新增 2：设置环境变量，让 Puppeteer 使用系统安装的 Chromium，跳过自带下载】
ENV PUPPETEER_SKIP_CHROMIUM_DOWNLOAD=true
ENV PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium-browser

# 【新增 3：全局安装 xhs-mcp】
RUN pnpm add -g xhs-mcp@0.8.7

# 拷贝依赖
COPY --from=deps /app/node_modules ./node_modules

# 拷贝所有源码
COPY . .

# [关键点] 生成自定义位置的 Prisma Client
# 执行后，容器内会出现 /app/prisma-mysql-client 文件夹
RUN pnpm exec prisma generate --schema=./prisma-mysql/schema.prisma

# 环境变量
ENV NODE_ENV=production
EXPOSE 5000

# 启动
CMD ["pnpm", "start"]