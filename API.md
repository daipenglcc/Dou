# API 接口文档

主站接口入口：`https://douyin.vues.cn`（自有 Linux 服务器 Docker 部署）  
流式代理网关：`https://download.vues.cn`（Cloudflare Worker，负责大文件流式下载与兼容透传）

---

## POST `/api/parse` — 解析分享链接

**请求参数（JSON 或 `x-www-form-urlencoded`）：**

| 参数 | 必填 | 说明 |
|------|------|------|
| `shareText` / `shareLink` | 二选一 | 分享文本或链接 |
| `direct` | 否 | 传 `1` 返回原始 CDN 直链（Web / 小程序均传 `1`）；不传则自动包装为 `/api/proxyFile` |
| `openid` | 否 | 微信/Web 用户标识，传入时异步写入 `parse_records` |
| `nocache` | 否 | 传 `1` 跳过服务端 5 分钟内存缓存 |

**返回示例：**

```json
{
  "success": true,
  "data": {
    "platform": "douyin",
    "platform_name": "抖音",
    "platform_icon": "/images/app/douyin.svg",
    "project": {
      "project_id": "7585327348816579877",
      "title": "视频标题",
      "desc": "",
      "type": "video",
      "cover": "https://p26-sign.douyinpic.com/...",
      "url_list": ["https://v3-dy-o.zjcdn.com/..."],
      "size_list": [12164316],
      "direct_flags": [true],
      "preview_use_proxy": false,
      "download_limit_msg": ""
    },
    "author": {
      "author_id": "123456",
      "nickname": "作者昵称",
      "avatar": "https://..."
    },
    "statistics": {
      "digg_count": 10000,
      "comment_count": 500,
      "share_count": 200,
      "collect_count": 1000
    }
  },
  "config": {
    "maxDownloadSizeMB": 100,
    "maxDownloadSizeBytes": 104857600,
    "maxDownloadLimitMsg": "当前视频超过 100MB，受小程序平台规则限制，暂不支持直接下载保存。"
  },
  "message": "解析成功",
  "timestamp": "2026-12-01T07:00:00.000Z"
}
```

---

## GET `/api/proxyFile` & `/api/download-stream` — 流式代理下载

- `/api/proxyFile`：代理转发远程媒体（支持 `Range` 分片播放与拖动），B 站域名自动补 `Referer`；
- `/api/download-stream`：以附件下载形式输出视频流，支持 `title` 指定下载文件名。

**Query 参数：**

| 参数 | 必填 | 说明 |
|------|------|------|
| `url` | 是 | 远程媒体 URL（需命中 `ALLOWED_HOST_SUFFIXES`） |
| `title` | 否 | 仅 `/api/download-stream` 使用，自定义下载文件名 |
| `fallback` | 否 | 客户端直连失败降级时传 `1`，由服务端异步记录并按 24h 冷却发邮件提醒 |

---

## GET `/api/examples` — 示例链接与小程序远程配置

- 可选 Query：`platform`、`type`、`nocache=1`；
- 返回 `data`（示例数组）与 `mpConfig`（小程序远程配置：公告、文案、平台列表、教程、分享图、超时与并发数），Cloudflare 边缘缓存 60 秒。

## GET `/api/config` & `/api/direct-domains` — 查看运行配置与直连白名单

- `/api/config`：返回当前下载大小限制、直连域名白名单 `directDomains` 与 `mpConfig`；
- `/api/direct-domains`：返回精确直连子域名数组及带 `https://` 前缀的 `httpsList`。

## GET `/api/records` & POST `/api/records` — 解析历史记录

- `GET /api/records`：按时间倒序分页返回解析历史（每条附带 `platform_name`、`platform_icon` 与 `+08:00` 时区 `created_at`）。支持 Query `page`（默认 `1`）、`pageSize` / `limit`（默认 `100`，上限 `200`），返回体附带 `pagination: { page, pageSize, hasMore }`；
- `POST /api/records`：供 Worker 边缘缓存命中时异步上报历史记录。

## GET `/api/wechat/login` — 微信小程序登录换取 openid

- Query：`code`（必填）。

## GET `/api/health-check` — 多平台解析与直连自检

- 传 `?notify=1` 时将自检结果（含待配置降级域名清单）发送至告警邮箱。
