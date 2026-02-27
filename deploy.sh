#!/bin/bash
# ------------------------------------------------------------------
# 部署脚本: 本地快速构建并启动 docker-compose 容器
# ------------------------------------------------------------------

set -e # 遇到错误即刻退出

echo "==> 🚀 开始部署 LifePilotServer..."

# 检查 .env 文件是否存在
if [ ! -f .env ]; then
  echo "⚠️ 警告: 未找到 .env 文件，将会使用默认环境变量或 docker-compose 中的默认值启动。"
# 如果你需要默认模板:
# cp .env.example .env
fi

echo "==> 🛑 停止现有容器..."
docker-compose down || true

echo "==> 🏗️  重新构建并启动容器组 (后台运行)..."
docker-compose up -d --build

echo "==> 🧹 清理悬空镜像 (释放磁盘空间)..."
docker image prune -f --filter "until=24h"

echo "==> ✅ 部署成功! 可使用 docker-compose logs -f 查看运行日志。"
