# ClassWebUI 课堂课件库

专为**希沃白板课堂授课**设计的 HTML 课件与视频存储网站：无需密码，直接通过网页上传、分文件夹整理、点击即可全屏使用。

## 核心特点

- **希沃白板触控友好**：所有主要按键（首页、上一级、路径切换、新建文件夹、上传课件、管理菜单、课件内控制条）全部集中放在**屏幕底部**，上方仅做标题展示，避免抬手点高处。
- **支持多种上传方式**：
  - 单个 `.html` / `.htm` 课件
  - HTML + 附带视频（`.mp4` / `.webm` / `.mov` 等）、图片、JS/CSS 多选上传
  - 整个课件文件夹上传（自动保留子目录结构，相对路径原生可用）
  - `.zip` 压缩包上传（服务端自动解压并识别入口 `index.html`）
  - 独立视频文件上传（自动内置播放器直接播放）
  - 上传后还可以在「管理 → 查看 / 追加视频与文件」里随时补传视频
- **文件夹归纳**：支持新建、重命名、多级嵌套、移动、删除文件夹。
- **视频拖动进度条**：服务端原生支持 HTTP `Range` 分片请求，HTML 课件里的 `<video>` 可流畅拖动播放。
- **双存储模式（适配 Azure 免费账户）**：
  - 未配置 Azure 时，自动使用本地磁盘 `data/` 目录。
  - 配置 `AZURE_STORAGE_CONNECTION_STRING` 后，自动切换为 **Azure Blob Storage** 云端持久化存储。

---

## 本地运行

```bash
npm install
npm start
```

打开浏览器访问 `http://localhost:3000`。

---

## 部署到 Azure 免费账户 + 绑定自定义域名

### 1. 创建 Azure Blob Storage（保存课件和视频）
1. 在 Azure Portal 创建 **Storage Account（存储账户）**：
   - 层级选 `Standard`，冗余选 `LRS`（最省钱/免费额度）。
2. 进入 `Access keys（访问密钥）`，复制 `Connection string（连接字符串）`。
3. 在 `Containers（容器）` 中创建一个容器，名称例如 `courseware`。
   - 如果希望视频直接走 Azure 节点播放、减少应用服务器流量，可以把该容器访问级别设为 `Blob（仅限 Blob 的匿名读取访问）`，并在环境变量里填入 `AZURE_PUBLIC_BASE_URL`。

### 2. 部署应用（推荐二选一）

#### 方案 A：Azure Container Apps（推荐，免费额度 + 免费自定义域名 HTTPS 证书）
1. 创建 Container App，部署方式选择本仓库的 `Dockerfile`（或绑定 GitHub 自动构建）。
2. 端口设置为 `3000`。
3. 在 **Environment variables（环境变量）** 添加：
   - `AZURE_STORAGE_CONNECTION_STRING` = 你的存储账户连接字符串
   - `AZURE_STORAGE_CONTAINER` = `courseware`
   - （可选）`AZURE_PUBLIC_BASE_URL` = `https://<你的存储账户名>.blob.core.windows.net/courseware`
4. 在 **Custom domains（自定义域）** 绑定你的域名，Azure 会自动签发免费 HTTPS 证书。

#### 方案 B：Azure App Service（F1 Free 免费版）
1. 创建 Web App，运行时选 **Node 20 LTS**，定价计划选 **F1 Free**。
2. 在 **Configuration → Application settings** 添加同样的环境变量：
   - `AZURE_STORAGE_CONNECTION_STRING`
   - `AZURE_STORAGE_CONTAINER` = `courseware`
   - `SCM_DO_BUILD_DURING_DEPLOYMENT` = `true`
3. 通过 GitHub / VS Code 部署代码。
4. 绑定自定义域名：F1 免费版本身不直接托管自定义 SSL 证书，建议将域名 DNS 托管到 **Cloudflare（免费）** 并开启代理（橙色云朵），即可免费获得 HTTPS。

---

## 环境变量说明

| 变量名 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `3000` | 服务监听端口 |
| `DATA_DIR` | `./data` | 本地存储模式的数据目录 |
| `MAX_UPLOAD_FILE_SIZE` | `524288000` | 单文件上传大小上限（字节，默认 500MB） |
| `AZURE_STORAGE_CONNECTION_STRING` | 空 | 填写后自动启用 Azure Blob Storage |
| `AZURE_STORAGE_CONTAINER` | `courseware` | Azure Blob 容器名 |
| `AZURE_PUBLIC_BASE_URL` | 空 | 可选：容器公开访问基础 URL（直链播放视频更省流） |
