<template>
  <view class="records-page">
    <view class="summary">
      <view>
        <text class="eyebrow">冻语</text>
        <text class="title">数据库记录</text>
      </view>
      <button class="refresh-btn" :disabled="loading" @click="loadRecords">刷新</button>
    </view>

    <view v-if="error" class="error-card">{{ error }}</view>

    <view v-if="loading" class="empty-card">正在读取记录...</view>
    <view v-else-if="records.length === 0" class="empty-card">暂无数据库记录</view>

    <view
      v-for="record in records"
      :key="record.id"
      class="record-card"
      @click="openDetail(record)"
    >
      <view class="record-top">
        <view>
          <text :class="['status-pill', record.status === 'success' ? 'success' : 'failed']">
            {{ record.status === 'success' ? '成功' : '失败' }}
          </text>
          <text class="record-id">#{{ record.id }}</text>
        </view>
        <text class="time">{{ formatTime(record.createdAt) }}</text>
      </view>

      <view class="main-line">
        <text class="operation">{{ record.operation || '未解析' }}</text>
        <text class="product">{{ record.product || record.rawText || '-' }}</text>
      </view>

      <view class="meta-grid">
        <view class="meta-item">
          <text class="meta-label">数量</text>
          <text class="meta-value">{{ record.quantity || '-' }}</text>
        </view>
        <view class="meta-item">
          <text class="meta-label">库位</text>
          <text class="meta-value">{{ record.location || '-' }}</text>
        </view>
      </view>

      <text v-if="record.errorMessage" class="error-line">{{ record.errorMessage }}</text>
    </view>
  </view>
</template>

<script setup>
import { ref } from 'vue'
import { onShow } from '@dcloudio/uni-app'
import { fetchWarehouseRecords } from '@/services/warehouse-api.js'

const records = ref([])
const loading = ref(false)
const error = ref('')

async function loadRecords() {
  loading.value = true
  error.value = ''
  try {
    records.value = await fetchWarehouseRecords(50)
  } catch (err) {
    error.value = err?.message || '读取数据库记录失败'
  } finally {
    loading.value = false
  }
}

function openDetail(record) {
  try {
    uni.setStorageSync('warehouse-current-record', JSON.stringify(record))
  } catch (_) {}
  uni.navigateTo({
    url: `/pages/warehouse/detail?id=${record.id}`
  })
}

function formatTime(value) {
  if (!value) return '-'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  const pad = (num) => String(num).padStart(2, '0')
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`
}

onShow(loadRecords)
</script>

<style scoped>
.records-page {
  min-height: 100vh;
  padding: 28rpx;
  box-sizing: border-box;
  background: #101828;
  color: #e4e7ec;
}

.summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
  width: 100%;
  box-sizing: border-box;
  margin-bottom: 24rpx;
}

.eyebrow {
  display: block;
  color: #7ee7b8;
  font-size: 22rpx;
  font-weight: 800;
}

.title {
  display: block;
  margin-top: 6rpx;
  color: #ffffff;
  font-size: 42rpx;
  font-weight: 900;
}

.refresh-btn {
  flex-shrink: 0;
  min-width: 132rpx;
  min-height: 68rpx;
  line-height: 68rpx;
  margin: 0;
  padding: 0 22rpx;
  border: none;
  border-radius: 8px;
  background: #2e90fa;
  color: #ffffff;
  font-size: 24rpx;
  font-weight: 800;
}

.refresh-btn[disabled] {
  opacity: 0.55;
}

.empty-card,
.error-card,
.record-card {
  width: 100%;
  box-sizing: border-box;
  border-radius: 8px;
}

.empty-card {
  padding: 36rpx 24rpx;
  color: #98a2b3;
  text-align: center;
  background: rgba(255, 255, 255, 0.04);
  border: 1px solid rgba(255, 255, 255, 0.08);
}

.error-card {
  padding: 18rpx 20rpx;
  margin-bottom: 18rpx;
  color: #f97066;
  line-height: 1.45;
  background: rgba(255, 68, 68, 0.12);
  border: 1px solid rgba(255, 68, 68, 0.25);
}

.record-card {
  padding: 22rpx;
  margin-bottom: 18rpx;
  background: rgba(255, 255, 255, 0.045);
  border: 1px solid rgba(255, 255, 255, 0.08);
}

.record-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12rpx;
}

.status-pill {
  display: inline-block;
  padding: 5rpx 12rpx;
  border-radius: 999px;
  font-size: 20rpx;
  font-weight: 800;
}

.status-pill.success {
  color: #101828;
  background: #7ee7b8;
}

.status-pill.failed {
  color: #ffffff;
  background: #f04438;
}

.record-id,
.time {
  color: #98a2b3;
  font-size: 22rpx;
}

.record-id {
  margin-left: 12rpx;
}

.main-line {
  display: flex;
  align-items: baseline;
  gap: 14rpx;
  margin-top: 18rpx;
}

.operation {
  color: #7ee7b8;
  font-size: 34rpx;
  font-weight: 900;
}

.product {
  flex: 1;
  min-width: 0;
  color: #ffffff;
  font-size: 30rpx;
  font-weight: 800;
  overflow-wrap: anywhere;
}

.meta-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12rpx;
  margin-top: 18rpx;
}

.meta-item {
  padding: 14rpx;
  border-radius: 6px;
  background: rgba(126, 231, 184, 0.08);
}

.meta-label {
  display: block;
  color: #98a2b3;
  font-size: 20rpx;
}

.meta-value {
  display: block;
  margin-top: 6rpx;
  color: #e4e7ec;
  font-size: 24rpx;
  font-weight: 800;
  overflow-wrap: anywhere;
}

.error-line {
  display: block;
  margin-top: 16rpx;
  color: #f97066;
  font-size: 22rpx;
  line-height: 1.45;
}
</style>
