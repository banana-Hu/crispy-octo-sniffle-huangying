<template>
  <view class="detail-page">
    <view class="hero">
      <text class="eyebrow">记录详情</text>
      <text class="title">#{{ record.id || routeId || '-' }}</text>
      <text :class="['status', record.status === 'success' ? 'success' : 'failed']">
        {{ record.status === 'success' ? '写库成功' : '处理失败' }}
      </text>
    </view>

    <view v-if="!record.id" class="panel empty">未找到记录，请返回列表重新打开。</view>

    <view v-else>
      <view class="panel">
        <view class="section-title">识别文本</view>
        <text class="raw-text">{{ record.rawText || '-' }}</text>
      </view>

      <view class="panel">
        <view class="section-title">结构化结果</view>
        <view class="row">
          <text>操作</text>
          <text class="value">{{ record.operation || '-' }}</text>
        </view>
        <view class="row">
          <text>货品</text>
          <text class="value">{{ record.product || '-' }}</text>
        </view>
        <view class="row">
          <text>数量</text>
          <text class="value">{{ record.quantity || '-' }}</text>
        </view>
        <view class="row">
          <text>库位</text>
          <text class="value">{{ record.location || '-' }}</text>
        </view>
        <view class="row">
          <text>SKU</text>
          <text class="value">{{ record.sku || '-' }}</text>
        </view>
      </view>

      <view class="panel">
        <view class="section-title">入库信息</view>
        <view class="row">
          <text>来源</text>
          <text class="value">{{ sourceLabel }}</text>
        </view>
        <view class="row">
          <text>时间</text>
          <text class="value">{{ record.createdAt || '-' }}</text>
        </view>
        <view class="row">
          <text>音频</text>
          <text class="value">{{ record.audioPath ? '已保存' : '-' }}</text>
        </view>
      </view>

      <view v-if="record.errorMessage" class="panel error-panel">
        <view class="section-title">错误</view>
        <text class="error-text">{{ record.errorMessage }}</text>
      </view>
    </view>
  </view>
</template>

<script setup>
import { computed, ref } from 'vue'
import { onLoad } from '@dcloudio/uni-app'

const routeId = ref('')
const record = ref({})

const sourceLabel = computed(() => {
  if (record.value.source === 'audio') return '录音'
  if (record.value.source === 'text') return '文本测试'
  return record.value.source || '-'
})

onLoad((query) => {
  routeId.value = query?.id || ''
  try {
    const raw = uni.getStorageSync('warehouse-current-record')
    record.value = raw ? JSON.parse(raw) : {}
  } catch (_) {
    record.value = {}
  }
})
</script>

<style scoped>
.detail-page {
  min-height: 100vh;
  padding: 28rpx;
  box-sizing: border-box;
  background: #101828;
  color: #e4e7ec;
}

.hero {
  display: flex;
  align-items: baseline;
  gap: 14rpx;
  flex-wrap: wrap;
  margin-bottom: 22rpx;
}

.eyebrow {
  color: #7ee7b8;
  font-size: 22rpx;
  font-weight: 800;
}

.title {
  color: #ffffff;
  font-size: 44rpx;
  font-weight: 900;
}

.status {
  margin-left: auto;
  padding: 7rpx 16rpx;
  border-radius: 999px;
  font-size: 22rpx;
  font-weight: 800;
}

.status.success {
  color: #101828;
  background: #7ee7b8;
}

.status.failed {
  color: #ffffff;
  background: #f04438;
}

.panel {
  width: 100%;
  box-sizing: border-box;
  padding: 24rpx;
  margin-bottom: 18rpx;
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.045);
  border: 1px solid rgba(255, 255, 255, 0.08);
}

.section-title {
  color: #98a2b3;
  font-size: 22rpx;
  font-weight: 800;
  margin-bottom: 14rpx;
}

.raw-text {
  display: block;
  color: #ffffff;
  font-size: 30rpx;
  font-weight: 800;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 18rpx;
  padding: 14rpx 0;
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);
  color: #98a2b3;
  font-size: 26rpx;
}

.row:last-child {
  border-bottom: none;
}

.value {
  flex: 1;
  min-width: 0;
  color: #e4e7ec;
  text-align: right;
  font-weight: 800;
  overflow-wrap: anywhere;
}

.empty {
  color: #98a2b3;
  text-align: center;
}

.error-panel {
  border-color: rgba(255, 68, 68, 0.25);
  background: rgba(255, 68, 68, 0.1);
}

.error-text {
  color: #f97066;
  font-size: 24rpx;
  line-height: 1.45;
  overflow-wrap: anywhere;
}
</style>
