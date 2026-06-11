/**
 * 「冻语」冷库语音仓储后端 — Fastify 应用构建
 *
 * 7 大对外接口：
 *   [1] GET  /health                  健康检查
 *   [2] POST /api/audio/upload         接收 OPUS 音频，保存至 uploads/audio
 *   [3] POST /api/transcript/parse     音频 → ASR → 结构化库存 JSON 单据
 *   [4] POST /api/stock/check          单据校验 → TTS 播报文案
 *   [5] POST /api/stock/query          货品库存查询（模糊匹配）
 *   [6] POST /api/stock/report         批量盘点 → Markdown 报告
 *   [7] GET  /api/records              全量操作历史记录
 *
 * 辅助接口：
 *   GET  /api/frozen/catalog           货品目录 + 库位 + 热词
 *   POST /api/manual/query             维修手册语音查询（Mechanic AI）
 *   GET  /api/manual/catalog           维修手册目录
 */

import fs from 'node:fs/promises'
import path from 'node:path'
import fastify from 'fastify'
import cors from '@fastify/cors'
import multipart from '@fastify/multipart'
import fastifyStatic from '@fastify/static'
import { config } from './config.js'
import { healthRoutes } from './routes/health.js'
import { audioRoutes } from './routes/audio.js'
import { frozenRoutes } from './routes/frozen.js'
import { stockRoutes } from './routes/stock.js'
import { recordRoutes } from './routes/records.js'
import { manualRoutes } from './routes/manual.js'

export async function buildApp(options = {}) {
  // 确保必要目录存在
  await fs.mkdir(config.uploadDir, { recursive: true })
  await fs.mkdir(path.dirname(config.recordsFile), { recursive: true })

  const app = fastify({
    logger: {
      level: process.env.LOG_LEVEL || 'info'
    },
    ...options
  })

  // ── CORS ──
  await app.register(cors, { origin: true })

  // ── 文件上传（字段名 audio，80MB 上限）──
  await app.register(multipart, {
    limits: { files: 1, fileSize: config.maxFileSizeBytes }
  })

  // ── 静态文件服务（已上传音频可公网访问）──
  await app.register(fastifyStatic, {
    root: config.uploadDir,
    prefix: '/uploads/audio/'
  })

  // ── 注册路由 ──
  await app.register(healthRoutes)                              // GET /health
  await app.register(audioRoutes, { prefix: '/api/audio' })    // POST /api/audio/upload
  await app.register(frozenRoutes)
  await app.register(stockRoutes, { prefix: '/api/stock' })                             // /api/transcript/parse, /api/stock/*, /api/frozen/*
  await app.register(recordRoutes)                             // GET /api/records
  await app.register(manualRoutes)                             // POST /api/manual/query, GET /api/manual/catalog

  // ── 404 ──
  app.setNotFoundHandler(async (request, reply) => {
    return reply.code(404).send({
      success: false,
      error: 'not_found',
      message: `Route ${request.method} ${request.url} not found`
    })
  })

  // ── 全局异常兜底 ──
  app.setErrorHandler(async (error, request, reply) => {
    request.log.error(error)
    const statusCode = error.statusCode || 500
    return reply.code(statusCode).send({
      success: false,
      error: error.code || 'internal_error',
      message: error.message || 'Internal Server Error'
    })
  })

  return app
}
