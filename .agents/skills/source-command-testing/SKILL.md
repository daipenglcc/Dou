---
name: "source-command-testing"
description: "平台解析测试 — 使用分享文本测试解析接口验证返回值"
---

# source-command-testing

Use this skill when the user asks to run the migrated source command `testing`.

## Command Template

# 平台解析测试

## 启动服务

```bash
cd /Users/Shared/Previously\ Relocated\ Items/Security/object/Dou
npm run dev
```

## 测试解析接口

```bash
curl -X POST http://localhost:7777/api/parse \
  -H "Content-Type: application/json" \
  -d '{"shareText": "分享链接"}'
```

## 验证返回格式

```json
{
  "success": true,
  "data": {
    "project": {
      "project_id": "string",
      "title": "string",
      "type": "video|image",
      "cover": "string(proxy-url)",
      "url_list": ["string(proxy-urls)"]
    },
    "author": {
      "nickname": "string",
      "avatar": "string"
    },
    "statistics": {
      "digg_count": 0,
      "comment_count": 0,
      "share_count": 0,
      "collect_count": 0
    },
    "platform": "douyin|xiaohongshu|kuaishou|bilibili"
  }
}
```

## 验证要点

- `project.type` 与实际内容匹配
- `project.url_list` 不为空
- `project.cover` 以 `/api/proxyFile?url=` 开头
- `statistics` 各字段为数字类型

$*
