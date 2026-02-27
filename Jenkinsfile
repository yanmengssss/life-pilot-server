pipeline {
    agent any

    environment {
        // 定义镜像名称
        IMAGE_NAME = "todolist-server"
        
        // 从 Jenkins Pipeline 参数获取所需的环境变量
        QN_AK     = "${params.QN_AK}"
        QN_SK     = "${params.QN_SK}"
        QN_BUCKET_NAME = "${params.QN_BUCKET_NAME}"
        MYSQL_URL = "${params.MYSQL_DATABASE_URL}"
        REDIS_URL = "${params.REDIS_DATABASE_URL}"
        EMAIL     = "${params.EMAIL}"
        PASS      = "${params.EMAIL_PASS}"
    }

    stages {
        stage('Checkout') {
            steps {
                // 方法一：如果 LifePilotServer 是 Git 仓库凭证 (Username with password 或 SSH Username with private key)
                // 请将下面的 url 替换为你的实际 Git 仓库地址
                // 如果你已经在 Jenkins 项目配置页配置了 Git 仓库和凭证，可以直接使用 `checkout scm`
                checkout([$class: 'GitSCM', 
                    branches: [[name: '*/main']],  // 或 */master
                    userRemoteConfigs: [[
                        credentialsId: 'LifePilotServer', 
                        url: 'https://github.com/your-username/LifePilotServer.git' // TODO: 修改为你的实际仓库地址
                    ]]
                ])
                
                // 【注意】如果你在任务界面直接填了代码库和选择了 LifePilotServer 凭证，可以把上面那一段删掉，直接写下面这句：
                // checkout scm
            }
        }

        stage('Create Env File') {
            steps {
                // 动态创建 .env 文件，注入需要的环境变量
                sh """
                echo "QN_AK=${env.QN_AK}" > .env
                echo "QN_SK=${env.QN_SK}" >> .env
                echo "QN_BUCKET_NAME=${env.QN_BUCKET_NAME}" >> .env
                echo "MYSQL_DATABASE_URL=${env.MYSQL_URL}" >> .env
                echo "REDIS_DATABASE_URL=${env.REDIS_URL}" >> .env
                echo "EMAIL=${env.EMAIL}" >> .env
                echo "EMAIL_PASS=${env.PASS}" >> .env
                """

                sh "ls -la .env" // 验证 .env 生成情况
            }
        }

        stage('Docker Build & Deploy Locally') {
            steps {
                // 使用已经存在的 docker-compose.yml 重新构建并启动容器
                sh "docker-compose down || true"
                sh "docker-compose up -d --build" // --build 会重新根据最新代码打包镜像
                
                // (可选) 清理不再使用的旧镜像，防止 Jenkins 磁盘爆满
                sh "docker image prune -a -f --filter 'until=24h' || true"
            }
        }

        /* 
        ========================================================================================
        可选：如果 LifePilotServer 是你的【部署服务器的 SSH 凭证】（想要构建后发布到另一台服务器运行）
        请取消注释下方代码，屏蔽上面的 `Docker Build & Deploy Locally`
        ========================================================================================
        
        stage('Deploy to Remote Server') {
            steps {
                // 需要在 Jenkins 安装 SSH Agent 插件
                sshagent(credentials: ['LifePilotServer']) {
                    // 同步代码和 .env 到远程服务器、然后通过 docker-compose 重启
                    sh '''
                    scp -o StrictHostKeyChecking=no -r ./* user@remote_ip:/www/LifePilotServer/
                    scp -o StrictHostKeyChecking=no .env user@remote_ip:/www/LifePilotServer/
                    ssh -o StrictHostKeyChecking=no user@remote_ip "cd /www/LifePilotServer && docker-compose down && docker-compose up -d --build"
                    '''
                }
            }
        }
        */
    }

    post {
        success {
            echo '🎉 部署成功！'
        }
        failure {
            echo '❌ 部署失败，请检查 Jenkins 构建日志。'
        }
    }
}