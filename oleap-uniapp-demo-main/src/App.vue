<script>
export default {
  onLaunch() {}
}
</script>

<style>
page {
  min-height: 100%;
  background: #f4f6f8;
  color: #111827;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
}

.page {
  min-height: 100vh;
  padding: 28rpx;
  box-sizing: border-box;
  background: #f4f6f8;
}

.panel {
  background: #ffffff;
  border: 1px solid #e1e7ef;
  border-radius: 8px;
  padding: 28rpx;
  margin-bottom: 22rpx;
  box-shadow: 0 8rpx 24rpx rgba(15, 23, 42, 0.04);
}

.title {
  font-size: 38rpx;
  font-weight: 800;
  margin-bottom: 18rpx;
}

.section-title {
  color: #0f172a;
  font-size: 28rpx;
  font-weight: 800;
  margin-bottom: 14rpx;
}

.muted {
  color: #667085;
  font-size: 24rpx;
}

.row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
  padding: 16rpx 0;
  border-bottom: 1px solid #edf1f5;
}

.row:last-child {
  border-bottom: 0;
}

.value {
  color: #111827;
  font-size: 25rpx;
  text-align: right;
  word-break: break-all;
  font-weight: 600;
}

.button-row {
  display: flex;
  gap: 16rpx;
  flex-wrap: wrap;
}

.primary-button,
.secondary-button,
.danger-button {
  min-width: 180rpx;
  height: 78rpx;
  line-height: 78rpx;
  border-radius: 6px;
  font-size: 26rpx;
  font-weight: 650;
  margin: 0;
  border: 0;
}

.primary-button {
  color: #ffffff;
  background: #2563eb;
}

.secondary-button {
  color: #1f2937;
  background: #eef2f7;
  border: 1px solid #d7dee8;
}

.danger-button {
  color: #ffffff;
  background: #dc2626;
}

.list-item {
  padding: 20rpx 0;
  border-bottom: 1px solid #edf1f5;
}

.list-item:last-child {
  border-bottom: 0;
}

.code {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 22rpx;
  color: #344054;
  line-height: 1.45;
  word-break: break-all;
}
</style>
