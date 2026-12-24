import { defineConfig } from 'vitest/config'

// guard / git 相关测试会起真实 git 子进程，visual-gate 会起真浏览器。
// 全量并发跑时默认 5s 超时会随机打挂（串行全过），这里放宽超时并限制并发。
export default defineConfig({
  test: {
    testTimeout: 60_000,
    hookTimeout: 60_000,
    maxWorkers: '50%',
  },
})
