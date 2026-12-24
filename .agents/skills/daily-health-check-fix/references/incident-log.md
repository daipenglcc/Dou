# Dou 每日自检故障修复与兜底台账

本台账按时间倒序记录历次自检异常的排查过程、根因分类与兜底增强措施。每次排查新异常前，请先查阅本文件，避免重复踩坑并持续完善兜底策略。

---

## 常见故障模式速查（已沉淀兜底规则）

| 平台 | 已知高频坑点 | 现行兜底机制 |
| --- | --- | --- |
| **抖音 · 视频** | `aweme/detail` 触发 Argus 403 风控；`_ROUTER_DATA` 下线 `videoInfoRes` | 优先调用 `iesdouyin` `slidesinfo` API，并直接读取 `data_size` 跳过 `HEAD` |
| **抖音 · 图集** | Vercel 云主机 IP 被 `/note/` 页面拦截；JSON-LD 偶发空 `url_list` | `src/` 解析器双出口 IP 池（Vercel 直连 + Cloudflare `/api/edge-fetch` 受限白名单中继）× 双域名（`iesdouyin`/`douyin`）× 5 蜘蛛 UA 分批竞速 + `slidesinfo`/`detail`/`_ROUTER_DATA` 逐级兜底 + 强制校验 `images.length > 0` |
| **小红书 · 视频/图集** | Vercel AWS `hkg1` 访问短链 `xhslink.cn` 被静默丢包超时；Mobile H5 的 `h264[0]`（`MINI_APP_259`）带水印；部分 `pre_post/` 原片无 `.mp4` 后缀且 `hw`/`bd`/`bak` CDN 透传 `application/octet-stream` 导致小程序相册保存失败 | 短链双出口 302 展开 + 四级多 IP 落地页抓取（Mobile H5 优先）；视频四级无水印优选（`consumer.originVideoKey` 优先 `sns-video-al.xhscdn.com` 且自动竞速校验 `video/*` MIME 或视频扩展名，超 100MB 或全节点缺视频 MIME 时改选合规无水印转码流 → 无水印 H.264 → 无水印 H.265/AV1 → 原 `MINI_APP_259` 末级兜底）；代理接口遇视频 `application/octet-stream` 自动补 `video/mp4`；图集优先 `fileId` 拼 `sns-img-bd.xhscdn.com` 无水印原图 |
| **快手 · 视频/图集** | 页面结构变动，视频地址嵌套层级不固定 | 递归搜索 `window.INIT_STATE` 中含 `mainMvUrls` / 图集字段的对象 |
| **哔哩哔哩 · 视频** | Cloudflare IP 访问 `m.bilibili.com` 返 `HTTP 412`；视频流防盗链 `403` | Worker 优先调官方 JSON API (`api.bilibili.com/x/web-interface/view`)，遇风控自动回源 Vercel；代理与健康检查自动补 `Referer: https://www.bilibili.com/` |
| **今日头条 · 视频** | 抓 HTML 只能拿到网页链接而非真实 MP4 | 改用 `m.toutiao.com/i{id}/info/v2/` + Base64 解码 `play_auth_token_v2` 换取 `vod.bytedanceapi.com` 真实 MP4 直链 |
| **下载代理与 DNS** | 腾讯云 SCF 存在 6MB 响应体硬上限（HTTP 406）；切 Cloudflare DNS 时可能漏同步子域名 | 全面采用 Cloudflare Workers 零缓冲流式转发；切 NS 前核对 `douyin`（Vercel）与 `download`（CF Worker）记录完整 |

---

## 历次故障修复记录

### 2026-12-24 | 小红书 · 视频 — `pre_post/` 无后缀原片直连 `application/octet-stream` 导致小程序保存相册失败
- **问题反馈**：DouMP 小程序解析小红书视频 `https://xhslink.com/o/3kSlc2NXi9P`（《同一轮月亮》），直连下载到 100% 后提示「保存失败，请授权相册权限」，但其他视频均正常。
- **根因分类**：`D / C` — 该视频 `originVideoKey` 为无扩展名路径 `pre_post/1040g2t03294ld11d527g4a4o3f9n9nvh067mro0`（`ffprobe` 确认为标准 H.264+AAC MP4，86.2MB）。此前排第 1 的主力节点 `sns-video-hw.xhscdn.com`（以及 `bd`/`bak-v1`）透传源站 `Content-Type: application/octet-stream`，而 `sns-video-al.xhscdn.com` 会规范返回 `Content-Type: video/mp4`。小程序端 `wx.downloadFile` 未指定 `.mp4` 的 `filePath`，在既无后缀又非 `video/*` MIME 时生成无扩展名临时文件，导致 `wx.saveVideoToPhotosAlbum` 校验失败，且 `fail` 回调未区分错误原因一律误报相册权限不足。
- **修复与兜底措施**：
  - `src/utils/platforms/xiaohongshuParser.js`：将 `sns-video-al.xhscdn.com` 调为 `ORIGIN_VIDEO_CDN_HOSTS` 首位主力节点；`probeOriginVideoUrl()` 增加 `hasValidVideoMimeOrExt()` 校验与 `pickBestOriginCandidate()` 并发优选，若主力返回无后缀 `application/octet-stream` 自动竞速其余节点优先选取 `video/*` 节点；若全节点均缺少视频 MIME 与后缀，在 `resolveBestVideoUrl()` 中优先改选带 `.mp4` 的合规无水印转码流，无更优流时再回退原片。
  - `src/routes/video.js` 与 `cf-worker/worker.js`：`/api/proxyFile` 当 `mediaType=video` 且上游返回 `application/octet-stream` 或缺失 `Content-Type` 时，自动规范修正为 `video/mp4`（源站同时补全 `.mp4` 文件名后缀）。
  - 小程序端 `DouMP/pages/detail/detail.js`：视频下载显式传入 `${wx.env.USER_DATA_PATH}/dou_video_*.mp4` 确保后缀完整，下载前清理历史残留、保存 `complete` 与页面 `onUnload` 自动 `unlink` 防爆 200MB 配额，配额不足时自动回退微信默认临时目录；`wx.saveVideoToPhotosAlbum` 失败按 `errMsg` 精准区分相册权限、取消、空间不足、格式不支持与其他错误。
- **涉及文件**：`src/utils/platforms/xiaohongshuParser.js`、`src/routes/video.js`、`cf-worker/worker.js`、`DouMP/pages/detail/detail.js`
- **验证结果**：`npm run lint` 通过；`https://xhslink.com/o/3kSlc2NXi9P` 解析返回 `sns-video-al.xhscdn.com` 直连（`directFlag: true`，微信 Referer & CORS 均 `200 video/mp4`）；小红书示例视频与图集回归正常；`DouMP/pages/detail/detail.js` 语法检查与 4 项下载/清理/回退/错误分支模拟测试全通。

### 2026-12-07 | 全平台首次解析提速 & 哔哩哔哩解析多级兜底增强
- **问题反馈**：冷态首次解析耗时偏长（实测 `douyin.vues.cn` 套了 Cloudflare 小黄云绕路 + Worker MISS 同步等待 Neon 写库 + `resolveRedirectUrl` 多跳下载并丢弃整页 HTML + B 站丢弃 `durl.size` 触发无 Referer `HEAD` 403）。
- **根因分类**：`E / C` — 链路套娃代理、同步写库阻塞、短链展开未及时停止及 B 站未复用官方轻量 JSON 与流体积字段。
- **修复与兜底措施**：
  - `douyin.vues.cn` DNS 由 Cloudflare Proxied 切换为「仅 DNS」直连 Vercel `hkg1`；
  - `cf-worker/worker.js`：`POST /api/parse` MISS 时改为跳过源站同步写库，通过 `ctx.waitUntil` 异步落库并失效记录第 1 页缓存；`GET /api/examples` 后台预热改为先发 1ms 轻量 `/api/direct-domains` 拉热 Vercel 再按需预热记录页；
  - `src/utils/resolveRedirect.js` 与 `src/utils/edgeFetch.js`：改为 `responseType: 'stream'` 读完头立即销毁流并支持 `stopWhen` 命中目标 ID 即停（抖音/B 站/头条/小红书全部接入），消除无谓的落地页 HTML 下载与多余跳转；
  - `src/utils/platforms/bilibiliParser.js`：前置策略 1（官方轻量 JSON `api.bilibili.com/x/web-interface/view`），原 `m.bilibili.com` HTML 抓取降为策略 2 兜底；同时直接透出 `durl.size` 填充 `size_list`；
  - `src/routes/video.js`：`getFileSize()` 补充 B 站 `Referer` 并将兜底超时由 `3000ms` 压缩至 `1500ms`。
- **涉及文件**：`cf-worker/worker.js`、`src/utils/resolveRedirect.js`、`src/utils/edgeFetch.js`、`src/utils/platforms/douyinParser.js`、`src/utils/platforms/xiaohongshuParser.js`、`src/utils/platforms/toutiaoParser.js`、`src/utils/platforms/bilibiliParser.js`、`src/routes/video.js`
- **验证结果**：`npm run lint` 通过；本地 8 项示例 8/8 通过（抖音视频 447ms、B 站策略 1 252ms / 策略 2 兜底 378ms 且自带 `65094789` 字节体积、头条 294ms），Worker 异步落库与预热单测全部通过。

### 2026-12-03 | 小红书 · 视频 & 图集 — 去除 `MINI_APP_259` 视频水印与 `rednote` 图集水印，升级四级无水印优选链
- **问题反馈**：解析 `https://xhslink.cn/o/92OZFNVWhVk` 返回 `sns-v27.rednotecdn.com/..._259.mp4` 带小红书平台 Logo 与作者名水印（同步复查发现海外图集 `!rnh5jpg` 亦带右下角 `rednote` 水印）。
- **根因分类**：`B` — 此前 `xiaohongshuParser.js` 直接取 `stream.h264[0].masterUrl`，而 Mobile H5 的 `h264[0]` 是专供小程序的带水印流 `MINI_APP_259`（`_259.mp4`），忽略了 Mobile H5 同步返回的原生无水印字段 `video.consumer.originVideoKey`、无水印 `h265` 流（`537`/`520`）及图集原始 `fileId`。
- **修复与兜底措施**：
  - `src/utils/platforms/xiaohongshuParser.js`：
    - 落地页策略调整为 `Mobile → Desktop → Edge-Mobile → Edge-Desktop`（Mobile H5 同时返回 `consumer.originVideoKey` 与无水印 `h265`，且 Vercel 线上直连穿透率最高，保留全部四级策略）；
    - 新增四级无水印视频优选链 `resolveBestVideoUrl()`：**① `originVideoKey` 拼装 `sns-video-bd/hw/al.xhscdn.com` 原生无水印 MP4（超过后端 `MAX_DOWNLOAD_SIZE_MB` 时自动改选体积合规的无水印转码流）→ ② 无水印 H.264（排除 `MINI_APP_259`）→ ③ 无水印 H.265/AV1（`537`/`520`）→ ④ 保留原 `MINI_APP_259` / `video.url` 作为末级兜底**；
    - 图集与封面新增 `buildWatermarkFreeImageUrl()`，优先提取 `fileId` 拼装 `https://sns-img-bd.xhscdn.com/${fileId}?imageView2/2/w/0/format/jpg` 无水印原图，缺失时回退原链接。
  - `src/utils/directDomains.js`：补充 `sns-video-bd.xhscdn.com` 与 `sns-img-bd.xhscdn.com` 两个固定无水印直连域名。
- **涉及文件**：`src/utils/platforms/xiaohongshuParser.js`、`src/utils/directDomains.js`
- **验证结果**：`npm run lint` 通过；抽帧目视核验 `originVideoKey`、`537`、`520` 及 `sns-img-bd.xhscdn.com` 原图均 100% 无水印，92OZFNVWhVk 返回 45.14MB 原生无水印直链，3kg7wxaSFW7（原片 256MB）自动降选 9.52MB 无水印流，1biSEj1qpIB 返回 4 张无水印原图。

### 2026-12-02 | 抖音 · 图集 & 小红书 · 视频/图集 & 今日头条 · 视频 — 源站单 IP 池受风控/超时与 HEAD 超时未降级修复
- **自检报错**：
  - 抖音 · 图集：`抱歉，抖音近期风控比较严，暂时没法解析啦，建议先试试其他平台~`（3989ms）
  - 小红书 · 视频 / 图集：`timeout of 15000ms exceeded`（15004ms / 15002ms）
  - 今日头条 · 视频：`媒体直链异常: timeout of 6000ms exceeded`（2223ms）
- **根因分类**：
  - 抖音 · 图集：`B` — CF Worker 瘦身为纯透传网关后，抖音 `/note/` 请求全部经由 Vercel AWS 香港（`hkg1`）单 IP 池发出，被抖音 Web WAF 拦截。
  - 小红书 · 视频/图集：`B` — 实测精准拆解出双段差异：Vercel AWS `hkg1` 仅对短链域名 `xhslink.cn` 静默丢包超时（10s×2=20.5s），但拿到真实 `xiaohongshu.com/discovery/item/...` 落地页后可在 1~2s 内成功提取视频与全部图集；相反 Cloudflare 边缘 200ms 即可展开 `xhslink.cn` 302，但直接访问落地页会被 `rednote.com` 强制跳登录页。
  - 今日头条 · 视频：`C` — 头条解析本身成功返回 `v11-default.365yg.com` MP4 直链，但 `healthCheck.js` 的 `probeHttpResource()` 未给 `axios.head()`（6s）包 `try/catch`，导致跨洋 `HEAD` 偶发超时直接抛错，未能降级走 `Range GET`。
- **修复与兜底措施**：
  - 在 `cf-worker/worker.js` 新增极简受限白名单抓取中继 `POST /api/edge-fetch`（支持 `redirect: 'follow' | 'manual'`，校验 `X-Edge-Token` 与 `ALLOWED_FETCH_HOST_SUFFIXES`，不含任何平台解析逻辑），并在 `src/utils/edgeFetch.js` 封装 `edgeFetchText` 与 `edgeResolveRedirectUrl`。
  - `src/utils/platforms/douyinParser.js`：`tryParseJsonLd` 增量升级为双 IP 池 × 双域名 × 5 蜘蛛 UA 分批竞速，且 `/note/` 路径在 JSON-LD 失败后不再跳过 `slidesinfo` 策略 A，保留全部四级兜底。
  - `src/utils/platforms/xiaohongshuParser.js`：新增 `resolveShortUrl()` 双出口轻量展开 `xhslink` 短链（Vercel 优先走 CF 边缘 `redirect: 'manual'` 仅取 302 `Location`），再对真实落地页执行四级多 IP 兜底链（`Desktop` → `Mobile` → `Edge-Desktop` → `Edge-Mobile`）。
  - `src/utils/healthCheck.js`：`probeHttpResource()` 为 `axios.head()`（8s）增加 `try/catch`，超时或非 2xx 均自动降级 `Range GET`（10s）；解析自检请求超时由 15s 放宽至 20s。
- **涉及文件**：`cf-worker/worker.js`、`src/utils/edgeFetch.js`、`src/utils/platforms/douyinParser.js`、`src/utils/platforms/xiaohongshuParser.js`、`src/utils/healthCheck.js`、`AGENTS.md`
- **验证结果**：`npm run lint` 通过；线上 `GET https://douyin.vues.cn/api/health-check` 实测 **8/8 全部通过**（抖音图集 1797ms/35张、小红书视频 1872ms/12.15MB、小红书图集 2196ms/4张、今日头条视频 1061ms/3.39MB），所有解析项均在 0.7s~2.4s 内完成。

### 2026-11-24 | 抖音 · 图集 — Cloudflare 节点偶发风控限频，升级四层垫底解析架构
- **自检报错**：`抱歉，抖音近期风控比较严，暂时没法解析啦，建议先试试其他平台~`
- **根因分类**：`B` — `www.douyin.com/note/{id}` 对单个 Cloudflare 出口 IP 短时间内连续请求会触发限频（实测第 1 次成功、随后连续失败），且原先仅请求 `www.douyin.com` 单域名、未启用 `iesdouyin.com` 蜘蛛通道，也未给抖音接入 Vercel 香港机房回源兜底。
- **修复与兜底措施**：
  - `douyinParser.js` 与 `cf-worker/worker.js` 同步升级 `tryDouyinJsonLd`：采用 **`iesdouyin.com/share/note/{id}/` + `www.douyin.com/note/{id}` 双域名 × 5 蜘蛛 UA（Googlebot / Baiduspider / Sogou / 360Spider / Bingbot）分批并发竞速**，并去除伪造 `Referer` 与假 Cookie。
  - `cf-worker/worker.js` 为抖音增加回源 Vercel 香港机房（`hkg1`）兜底，双 IP 池互补。
  - 预留环境变量 `DOUYIN_FALLBACK_API`，支持随时热插拔外部/自建垫底解析服务而无需改代码。
- **涉及文件**：`src/utils/platforms/douyinParser.js`、`cf-worker/worker.js`
- **验证结果**：本地与双端校验通过，`iesdouyin` + `douyin` 双域名 5 蜘蛛 UA 均实测返回完整 35 张图。

### 2026-11-23 | 今日头条 · 视频 — 抖音同步到头条的小视频（`from_aweme=1`）解析失败
- **自检报错**：`无法获取今日头条内容数据`（`m.toutiao.com/i{id}/info/v2/` 返回 `{"data":null,"success":false}`）
- **根因分类**：`B` — 今日头条 APP 中部分小视频来自抖音同步（重定向 URL 带 `from_aweme=1` / `aweme_sdk_share`），头条原生 `info/v2` 接口无此条目，但抖音 `iesdouyin` `slidesinfo` 接口可直接查询该 `itemId`。
- **修复与兜底措施**：
  - 在 `src/utils/platforms/toutiaoParser.js` 与 `cf-worker/worker.js` 中，检测到 `from_aweme=1` / `aweme_sdk_share` 或 `info/v2` 返回空时，自动降级调用抖音解析器（`iesdouyin/share/video/{itemId}/`）并将 `platform` 保持为 `'toutiao'`。
- **涉及文件**：`src/utils/platforms/toutiaoParser.js`、`cf-worker/worker.js`、`src/utils/examples.js`
- **验证结果**：`https://m.toutiao.com/is/NxDNuRHwULU/` 解析成功并返回无水印 MP4 直链。

### 2026-11-23 | 抖音 · 图集 & 小红书 · 视频 — 自检 2 项异常排查与兜底增强
- **自检报错**：
  - 抖音 · 图集：`未能找到抖音作品数据 (videoId: 7536784766104915238)`
  - 小红书 · 视频：`媒体直链异常: HTTP 404`
- **根因分类**：
  - 抖音 · 图集：`E / B` — 线上已切换至 `https://download.vues.cn/api/parse`（CF Worker，实测 3/3 成功），但 `healthCheck.js` 仍在测 Vercel 本地解析器（美东 IP 被抖音 `/note/` 拦截）。
  - 小红书 · 视频：`C / D` — Vercel 返回国际版直链 `sns-v28.rednotecdn.com`（阿里云 OSS），该 CDN 禁用 `HEAD` 请求返回 404，但 `Range GET` 正常返回 `206 video/mp4`；同时顺手查出 `cf-worker/worker.js` 代理白名单漏了 `rednotecdn.com`。
- **修复与兜底措施**：
  - `healthCheck.js` 默认改为请求线上实际入口 `https://download.vues.cn/api/parse`（保留 `HEALTH_CHECK_LOCAL=1` 本地调试开关）。
  - `healthCheck.js` 的 `checkMediaUrl()` 在 `HEAD` 失败时自动降级为 `GET + Range: bytes=0-1023` 探测，并自动为 B 站直链补充 `Referer`。
  - `cf-worker/worker.js` 的 `ALLOWED_HOST_SUFFIXES` 补充 `rednotecdn.com` 与 `rednote.com`，防止小程序代理下载 403。
- **涉及文件**：`src/utils/healthCheck.js`、`cf-worker/worker.js`、`src/routes/video.js`
- **验证结果**：`rednotecdn` Range GET 返回 `206 video/mp4`（12.15 MB），抖音图集在 CF Worker 连续 3/3 返回 35 张图，`npm run lint` 全绿通过。

### 2026-11-23 | 基础设施 — GitHub Actions 自检报 `Could not resolve host: douyin.vues.cn`
- **自检报错**：`curl: (6) Could not resolve host: douyin.vues.cn`
- **根因分类**：`E` — `vues.cn` DNS 迁移至 Cloudflare 时，自动导入漏掉了 `douyin` 指向 Vercel 的 CNAME 记录（`e06cff41b9a50714.vercel-dns-017.com`），导致全球递归 DNS 返回 NXDOMAIN。
- **修复与兜底措施**：
  - 在 Cloudflare DNS 补回 `douyin` 的 CNAME 记录。
  - 沉淀规则：今后凡变更 DNS/NS，必须用 `1.1.1.1` DoH 逐一核验 `douyin.vues.cn` 和 `download.vues.cn` 的解析与 HTTPS 状态。
- **涉及文件**：Cloudflare DNS 配置（无代码变更）
- **验证结果**：`https://douyin.vues.cn/` 与 `/api/records` 恢复 `HTTP/2 200`。

### 2026-11-20 | 抖音 · 视频 & 今日头条 · 视频 — 解析返回空资源或 HTML 网页
- **自检报错**：抖音 `403 Blocked by ArgusSecurityPlugin` / `url_list` 为空；头条返回 `text/html` 网页。
- **根因分类**：`B` — 抖音旧详情接口风控升级；头条旧逻辑直接将页面 URL 放入 `url_list`。
- **修复与兜底措施**：
  - 抖音新增策略 A：`iesdouyin` `slidesinfo` API，并限制 JSON-LD 仅在 `images.length > 0` 时返回成功。
  - 今日头条改用 `m.toutiao.com/i{id}/info/v2/` + Base64 解码 `play_auth_token_v2` 获取 `vod.bytedanceapi.com` 真实 MP4 地址。
- **涉及文件**：`src/utils/platforms/douyinParser.js`、`src/utils/platforms/toutiaoParser.js`、`cf-worker/worker.js`
- **验证结果**：抖音视频与头条视频均稳定返回真实 `video/mp4` 直链。
