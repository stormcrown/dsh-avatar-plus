import test from 'node:test'
import assert from 'node:assert/strict'
import { CARD_MARGIN, CARD_SIZE, HOVER_DELAY, computeCardPosition } from '../src/client/hover-card.js'

const card = { width: 156, height: 170 }
const viewport = { width: 1200, height: 800 }

test('悬停卡：停留 3 秒，大图用 256 原图显示成 192px', () => {
  assert.equal(CARD_SIZE, 192)
  assert.equal(HOVER_DELAY, 3000)
})

test('悬停卡定位：默认放右侧并垂直居中', () => {
  const position = computeCardPosition({ left: 800, top: 400, width: 32, height: 32 }, card, viewport)
  assert.deepEqual(position, { left: 842, top: 331 })
})

test('悬停卡定位：右侧放不下就翻到左侧', () => {
  const position = computeCardPosition({ left: 1100, top: 400, width: 32, height: 32 }, card, viewport)
  assert.equal(position.left, 1100 - 10 - card.width)
})

test('悬停卡定位：越界时夹进视口边距', () => {
  const top = computeCardPosition({ left: 100, top: 0, width: 32, height: 32 }, card, viewport)
  assert.equal(top.top, CARD_MARGIN)
  const bottom = computeCardPosition({ left: 100, top: 790, width: 32, height: 32 }, card, viewport)
  assert.equal(bottom.top, viewport.height - card.height - CARD_MARGIN)
  const narrow = computeCardPosition({ left: 10, top: 100, width: 32, height: 32 }, card, { width: 200, height: 400 })
  // 窄视口：左侧放不下，夹到边距
  assert.equal(narrow.left, CARD_MARGIN)
})
