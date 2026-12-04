# 锁定 Node.js 20 LTS Alpine 镜像版本
FROM node:20-alpine

# 设置容器内的当前目录
WORKDIR /app

# 使用速度更快的国内镜像源
RUN npm config set registry https://registry.npmmirror.com

# 将依赖清单拷贝到容器中
COPY package.json package-lock.json ./

# 安装依赖（包括 devDependencies）
RUN npm ci --include=dev

# 将包括源文件在内的所有文件拷贝到容器中（在 .dockerignore 中的文件除外）
COPY . .

# 服务暴露的端口
EXPOSE 7777

# 直接由 node 作为 PID 1 启动，避免 npm 吞掉容器 SIGTERM 退出信号
CMD ["node", "src/app.js"]