pipeline {
    agent any

    environment {
        // 定义镜像名称和容器名称
        IMAGE_NAME = 'LifePilot-server'
        CONTAINER_NAME = 'LifePilot-server-app'
        
        // 我们刚才截图里看到的那个凭据 ID
        CRED_ID = 'LifePilotServer' 
    }

    stages {
        stage('Checkout') {
            steps {
                checkout scm
            }
        }

        stage('Build Docker Image') {
            steps {
                script {
                    echo "Building Docker Image: ${IMAGE_NAME}..."
                    // 根据当前代码重新打包镜像
                    sh "docker build -t ${IMAGE_NAME}:latest ."
                }
            }
        }

        stage('Deploy / Run Container') {
            steps {
                script {
                    echo "Deploying Docker Container: ${CONTAINER_NAME}..."
                    
                    // 检查并清理旧容器，防止端口冲突和重名报错
                    sh "docker stop ${CONTAINER_NAME} || true"
                    sh "docker rm ${CONTAINER_NAME} || true"
                    
                    // 获取刚才的 LifePilotServer.properties 机密文件
                    withCredentials([file(credentialsId: "${CRED_ID}", variable: 'SECRET_ENV_FILE')]) {
                        echo "Starting new container with environment file..."
                        
                        // 启动新容器
                        // ⚠️ 重点注意：你需要把下面的 8080:8080 换成你 todolist-server 实际使用的端口！
                        sh """
                            docker run -d \
                                --name ${CONTAINER_NAME} \
                                --restart unless-stopped \
                                -p 8080:8080 \
                                --env-file "${SECRET_ENV_FILE}" \
                                ${IMAGE_NAME}:latest
                        """
                    }
                }
            }
        }
    }

    post {
        always {
            echo "Cleaning up dangling images..."
            // 清理悬空镜像，防止把服务器磁盘占满
            sh "docker image prune -f"
        }
        success {
            echo "✅ Pipeline deployed successfully! Container ${CONTAINER_NAME} is running."
        }
        failure {
            echo "❌ Pipeline deployment failed! Please check logs."
        }
    }
}