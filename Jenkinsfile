pipeline {
    agent any

    environment {
        // 定义镜像名称
        IMAGE_NAME = "todolist-server"
        
        // 💡 核心修改点：直接通过凭据 ID 获取机密文件
        // Jenkins 会把这个安全文件临时存放在服务器上，并将路径赋值给 MY_ENV_FILE 变量
        MY_ENV_FILE = credentials('LifePilotServer')
    }

    stages {
        stage('Checkout') {
            steps {
                checkout scm
            }
        }

        stage('Prepare Env File') {
            steps {
                // 💡 核心修改点：直接将凭据文件复制到当前工作目录，并命名为 .env
                sh 'cp $MY_ENV_FILE .env'
                
                // 验证 .env 生成情况 (注意：出于安全考虑，不要 cat 打印文件内容)
                sh "ls -la .env" 
            }
        }

        stage('Docker Build & Deploy Locally') {
            steps {
                // 使用 docker compose 重建并启动容器
                sh "docker compose down || true"
                sh "docker compose up -d --build" 
                
                // (可选) 清理不再使用的旧镜像，防止 Jenkins 磁盘爆满
                sh "docker image prune -a -f --filter 'until=24h' || true"
            }
        }

    }

    post {
        success {
            echo '🎉 构建与部署成功！'
        }
        failure {
            echo '❌ 部署失败，请检查 Jenkins 构建日志。'
        }
    }
}