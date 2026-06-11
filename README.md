# 黄莺项目仓库

本仓库包含 Oleap 耳机教学实训系统的前端和后端项目。

---

## 项目结构

```
huangying/
├── oleap-fastify-demo/      # 后端服务项目
├── oleap-uniapp-demo-main/  # 前端 UniApp 项目
├── freezevoice.keystore     # Android 签名密钥
└── README.md                # 项目说明文档
```

---

## 一、oleap-fastify-demo（后端项目）

### 项目简介

基于 **Fastify** 的 Node.js 后端服务，为 Oleap 耳机 App 提供：
- 音频文件上传和处理
- Mock AI 转写服务（教学演示）
- 语音助手功能
- 库存管理（冷存储）

### 技术栈

- **框架**: Fastify
- **语言**: JavaScript (ES6+)
- **存储**: JSON 文件存储
- **AI 服务**: Mock AI + LLM 服务

### 快速启动

```bash
cd oleap-fastify-demo
npm install
npm run dev
```

服务默认运行在 `http://localhost:3000`

### 主要 API 接口

| 接口 | 方法 | 说明 |
|------|------|------|
| `/health` | GET | 健康检查 |
| `/audio` | POST | 音频上传 |
| `/records` | GET/POST | 记录管理 |
| `/frozen` | GET/POST | 冷存储管理 |
| `/manual` | POST | 手动操作 |
| `/stock` | GET | 库存查询 |

### 目录结构

```
oleap-fastify-demo/
├── src/
│   ├── routes/          # 路由模块
│   │   ├── audio.js     # 音频处理
│   │   ├── frozen.js    # 冷存储
│   │   ├── health.js    # 健康检查
│   │   ├── manual.js    # 手动操作
│   │   ├── records.js   # 记录管理
│   │   └── stock.js     # 库存查询
│   ├── services/        # 服务模块
│   │   ├── asr-service.js       # ASR 语音识别
│   │   ├── inventory-database.js # 库存数据库
│   │   ├── llm-service.js       # LLM 服务
│   │   ├── mock-ai.js           # Mock AI
│   │   ├── record-service.js    # 记录服务
│   │   ├── tts-service.js       # TTS 语音合成
│   │   └── voice-command-parser.js # 语音命令解析
│   ├── prompt/          # AI 提示词
│   ├── app.js           # 应用配置
│   ├── config.js        # 环境配置
│   └── server.js        # 服务入口
├── data/                # 数据存储
├── uploads/             # 上传文件
└── scripts/             # 工具脚本
```

---

## 二、oleap-uniapp-demo-main（前端项目）

### 项目简介

基于 **UniApp** 的跨平台移动应用，通过 BLE（低功耗蓝牙）连接 Oleap 耳机，实现：
- 蓝牙设备扫描与连接
- 实时录音与音频波形显示
- 离线文件（Flash）管理
- 语音助手交互
- 库存管理（仓库模块）

### 技术栈

- **框架**: UniApp (Vue 3)
- **蓝牙 SDK**: UTS 原生插件（Android/iOS）
- **音频解码**: OpusDecoder
- **UI**: 自定义组件

### 快速启动

1. 使用 HBuilderX 打开项目
2. 安装依赖：
```bash
npm install
```
3. 运行到 Android/iOS 设备或模拟器

### 页面结构

| 页面 | 路径 | 功能 |
|------|------|------|
| 首页 | `pages/index/index.vue` | 扫描、连接、导航入口 |
| 设备状态页 | `pages/device/device.vue` | 电量、SN、版本、EQ |
| 实时录音页 | `pages/record/record.vue` | 录音、波形、WAV 输出 |
| Flash 文件页 | `pages/flash/flash.vue` | 离线文件列表、下载 |
| 仓库管理页 | `pages/warehouse/` | 库存记录、详情、操作 |

### BLE SDK 功能

| 功能 | Android | iOS |
|------|---------|-----|
| 蓝牙权限处理 | ✅ | ✅ |
| 扫描 Oleap 设备 | ✅ | ✅ |
| GATT 连接 | ✅ | ✅ |
| 控制协议（电量、SN、EQ） | ✅ | ✅ |
| 实时录音 | ✅ | ✅ |
| OPUS 帧解码 | ✅ | ✅ |
| WAV/MP3 输出 | ✅ | ✅ |
| Flash 文件下载 | ✅ | ⏳ |

### 目录结构

```
oleap-uniapp-demo-main/
├── src/
│   ├── pages/           # 页面组件
│   │   ├── device/      # 设备状态页
│   │   ├── flash/       # Flash 文件页
│   │   ├── index/       # 首页
│   │   ├── record/      # 录音页
│   │   └── warehouse/   # 仓库管理
│   ├── components/      # 公共组件
│   ├── composables/     # Vue 组合式函数
│   ├── services/        # 服务层
│   ├── store/           # 状态管理
│   ├── static/          # 静态资源
│   ├── uni_modules/     # UniApp 模块
│   │   └── oleap-ble-sdk/  # BLE SDK
│   │       ├── utssdk/
│   │       │   ├── app-android/  # Android 原生
│   │       │   └── app-ios/       # iOS 原生
│   │       └── test-fixtures/     # 测试数据
│   └── utils/           # 工具函数
├── server/              # 本地服务
│   ├── data/            # 服务数据
│   └── index.mjs        # 服务入口
├── scripts/             # 验收脚本
├── docs/                # 文档
└── unpackage/           # 构建产物
```

---

## 三、开发验收进度

| Phase | 内容 | 状态 |
|-------|------|------|
| Phase 0 | 项目基线、SDK 骨架 | ✅ |
| Phase 1 | Android 权限和蓝牙连接 | ✅ |
| Phase 2 | Android 控制协议 | ✅ |
| Phase 3 | Android 实时录音 | ✅ |
| Phase 4 | Android Flash 文件 | ✅ |
| Phase 5 | iOS CoreBluetooth | ✅ |
| Phase 5+ | iOS 实时录音 | ✅ |

---

## 四、签名密钥

`freezevoice.keystore` 用于 Android 应用签名发布。

---

## 五、相关文档

详细文档位于 `oleap-uniapp-demo-main/docs/` 目录：
- SDK API 文档
- 实现计划
- 测试计划
- 各阶段验收报告
- 二次开发指南

---

## 六、联系方式

如有问题，请联系项目维护者。

---

**最后更新**: 2026-05-28