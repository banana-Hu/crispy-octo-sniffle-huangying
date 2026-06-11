# 冻语后端代理

这个服务用于把手机端请求转发到百度千帆大模型，避免把 API Key 打包进 APK。

## 配置

复制 `.env.example` 为 `.env.local`，填入：

```ini
QIANFAN_API_KEY=你的百度千帆 API Key
QIANFAN_MODEL=deepseek-v3.1-250821
BAIDU_SPEECH_API_KEY=你的百度语音识别 API Key
BAIDU_SPEECH_SECRET_KEY=你的百度语音识别 Secret Key
BAIDU_SPEECH_RATE=16000
BAIDU_SPEECH_CHANNEL=1
BAIDU_SPEECH_DEV_PID=1537
WAREHOUSE_API_PORT=3000
```

## 启动

```bash
npm run server:warehouse
```

手机需要能访问电脑的局域网 IP，例如前端当前配置的是 `http://192.168.1.5:3000`。

## 已接入

- `POST /api/warehouse/parse-text`：文本指令转冷库结构化 JSON
- `POST /api/voice-process`：录音文件上传 → 百度 ASR → 千帆大模型解析 → 写入 SQLite
- `GET /api/warehouse/records`：查看最近入库记录
- `GET /api/warehouse/hot-words`：冷库热词
- `POST /api/warehouse/confirm`：确认操作

## 数据落盘

- 数据库：`server/data/warehouse.sqlite`
- 上传录音：`server/data/audio/`
