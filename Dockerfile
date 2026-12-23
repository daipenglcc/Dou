# 锁定 Node.js 22 LTS Alpine 镜像版本（内置 node:sqlite，零原生编译依赖）
FROM node:22-alpine

# 安装时区数据并设置默认为北京时间（确保 node-cron 定时任务与日志时区准确）
RUN apk add --no-cache tzdata
ENV TZ=Asia/Shanghai
ENV NODE_ENV=production

# 设置容器内的当前目录
WORKDIR /app

# 使用速度更快的国内镜像源
RUN npm config set registry https://registry.npmmirror.com

# 将依赖清单拷贝到容器中
COPY package.json package-lock.json ./

# 仅安装生产依赖，跳过 devDependencies 与 husky prepare 钩子
RUN npm ci --omit=dev --ignore-scripts

# 将包括源文件在内的所有文件拷贝到容器中（在 .dockerignore 中的文件除外）
COPY . .

# 服务暴露的端口
EXPOSE 7777

# 直接由 node 作为 PID 1 启动，避免 npm 吞掉容器 SIGTERM 退出信号
CMD ["node", "src/app.js"]