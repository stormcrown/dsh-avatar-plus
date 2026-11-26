import test from 'node:test'
import assert from 'node:assert/strict'
import {
  AVATAR_EXTS,
  avatarFileNames,
  avatarFileStem,
  contentTypeForExt,
  extFromMime,
  isAvatarKind,
  isSessionId,
  isSupportedExt,
  parseImageDataUrl,
  sessionAvatarNames,
  sessionAvatarStem,
} from '../src/pure/avatars.js'

test('isAvatarKind：只认 ai / user', () => {
  assert.equal(isAvatarKind('ai'), true)
  assert.equal(isAvatarKind('user'), true)
  assert.equal(isAvatarKind('AI'), false)
  assert.equal(isAvatarKind(''), false)
  assert.equal(isAvatarKind(undefined), false)
})

test('文件名规则：主干与全部扩展名', () => {
  assert.equal(avatarFileStem('ai'), 'avatar-ai')
  assert.equal(avatarFileStem('user'), 'avatar-user')
  assert.deepEqual(avatarFileNames('user'), AVATAR_EXTS.map((ext) => 'avatar-user' + ext))
  assert.equal(avatarFileNames('ai').length, AVATAR_EXTS.length)
})

test('扩展名与 Content-Type', () => {
  assert.equal(isSupportedExt('.PNG'), true)
  assert.equal(isSupportedExt('.bmp'), false)
  assert.equal(contentTypeForExt('.jpg'), 'image/jpeg')
  assert.equal(contentTypeForExt('.JPEG'), 'image/jpeg')
  assert.equal(contentTypeForExt('.webp'), 'image/webp')
  assert.equal(contentTypeForExt('.gif'), 'image/gif')
  assert.equal(contentTypeForExt('.png'), 'image/png')
  assert.equal(contentTypeForExt('.unknown'), 'image/png')
})

test('extFromMime：支持的图片 MIME', () => {
  assert.equal(extFromMime('image/png'), '.png')
  assert.equal(extFromMime('image/jpeg'), '.jpg')
  assert.equal(extFromMime('image/webp'), '.webp')
  assert.equal(extFromMime('image/gif'), '.gif')
  assert.equal(extFromMime('image/svg+xml'), null)
  assert.equal(extFromMime('text/plain'), null)
})

test('parseImageDataUrl：合法输入', () => {
  const parsed = parseImageDataUrl('data:image/png;base64,AAAA')
  assert.deepEqual(parsed, { ext: '.png', base64: 'AAAA' })
  assert.deepEqual(parseImageDataUrl('data:image/jpeg;base64,AAAA'), { ext: '.jpg', base64: 'AAAA' })
})

test('parseImageDataUrl：非法输入一律 null', () => {
  assert.equal(parseImageDataUrl(undefined), null)
  assert.equal(parseImageDataUrl(123), null)
  assert.equal(parseImageDataUrl('data:image/svg+xml;base64,AAAA'), null)
  assert.equal(parseImageDataUrl('data:image/png,AAAA'), null)
  assert.equal(parseImageDataUrl('data:image/png;base64,'), null)
  assert.equal(parseImageDataUrl('data:image/png;base64,AAA'), null)
  assert.equal(parseImageDataUrl('data:image/png;base64,AA*A'), null)
})

test('isSessionId：只收文件安全的会话 id', () => {
  assert.equal(isSessionId('session-5158f8ff-e88b-4b11-a5d3-96fb78eebfb6'), true)
  assert.equal(isSessionId('abc.def_1-2'), true)
  assert.equal(isSessionId(''), false)
  assert.equal(isSessionId('../evil'), false)
  assert.equal(isSessionId('has space'), false)
  assert.equal(isSessionId('中文'), false)
  assert.equal(isSessionId('a'.repeat(121)), false)
  assert.equal(isSessionId(123), false)
})

test('会话头像文件名：按 id + 种类拼，扩展名集合与全局一致', () => {
  assert.equal(sessionAvatarStem('abc', 'ai'), 'session-abc-ai')
  assert.equal(sessionAvatarStem('abc', 'user'), 'session-abc-user')
  assert.deepEqual(sessionAvatarNames('abc', 'ai'), AVATAR_EXTS.map((ext) => 'session-abc-ai' + ext))
  assert.equal(sessionAvatarNames('abc', 'user').length, AVATAR_EXTS.length)
})
