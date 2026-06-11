/**
 * 「冻语」冷库语音仓储后端 —— 服务配置
 *
 * 所有配置项可通过 .env 环境变量覆盖，无需改代码。
 */

import path from 'node:path'
import { fileURLToPath } from 'node:url'
import dotenv from 'dotenv'

dotenv.config({ quiet: true })

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function numberEnv(name, fallback) {
  const value = Number(process.env[name])
  return Number.isFinite(value) && value > 0 ? value : fallback
}

export const config = {
  // ── 服务 ──
  rootDir,
  host: process.env.HOST || '0.0.0.0',
  port: numberEnv('PORT', 3000),
  publicBaseUrl: process.env.PUBLIC_BASE_URL || 'http://127.0.0.1:3000',

  // ── 上传 ──
  uploadDir: path.resolve(rootDir, process.env.UPLOAD_DIR || 'uploads/audio'),
  maxFileSizeBytes: numberEnv('MAX_FILE_SIZE_MB', 80) * 1024 * 1024,

  // ── 持久化 ──
  recordsFile: path.resolve(rootDir, 'data/records.json')
}
