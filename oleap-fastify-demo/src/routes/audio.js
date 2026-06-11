/**
 * 音频上传路由 — POST /api/audio/upload
 *
 * 接收 uni-app 端 Oleap 耳机录制的 OPUS/WAV 音频文件，
 * 保存至 uploads/audio/ 目录，返回可公网访问的 URL。
 *
 * Content-Type: multipart/form-data
 * 字段名：audio
 */

import fs from 'node:fs'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { randomUUID } from 'node:crypto'
import { config } from '../config.js'
import { addRecord } from '../services/record-service.js'

const SAFE_EXT_PATTERN = /^\.[a-zA-Z0-9]+$/

function safeExtension(filename, mimetype) {
  const ext = path.extname(filename || '').toLowerCase()
  if (SAFE_EXT_PATTERN.test(ext)) return ext
  // MIME 类型兜底
  if (`${mimetype}`.includes('opus') || `${mimetype}`.includes('ogg')) return '.opus'
  if (`${mimetype}`.includes('wav'))  return '.wav'
  if (`${mimetype}`.includes('mpeg')) return '.mp3'
  return '.bin'
}

function publicUrl(fileName) {
  const base = config.publicBaseUrl.replace(/\/$/, '')
  return `${base}/uploads/audio/${encodeURIComponent(fileName)}`
}

export async function audioRoutes(app) {
  app.post('/upload', async (request, reply) => {
    const part = await request.file()

    if (!part) {
      return reply.code(400).send({
        success: false,
        error: 'audio_file_missing',
        message: '请使用字段名 audio 上传音频文件（OPUS / WAV）'
      })
    }

    // 提取额外字段（scene / operator 等）
    const fields = {}
    for (const [key, value] of Object.entries(part.fields || {})) {
      fields[key] = value?.value ?? value
    }

    const extension = safeExtension(part.filename, part.mimetype)
    const storedName = `${Date.now()}-${randomUUID()}${extension}`
    const storedPath = path.join(config.uploadDir, storedName)

    // 流式写入磁盘
    await pipeline(part.file, fs.createWriteStream(storedPath))

    const stat = await fs.promises.stat(storedPath)
    const uploaded = {
      originalName: part.filename,
      fileName: storedName,
      mimetype: part.mimetype,
      size: stat.size,
      path: storedPath,
      url: publicUrl(storedName)
    }

    return reply.send({
      success: true,
      data: {
        uploadedFile: uploaded,
        message: '音频已保存，可调用 POST /api/transcript/parse 进行语音识别'
      }
    })
  })
}
