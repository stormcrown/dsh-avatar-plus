/**
 * 多帧 zstd 解压（Host 半）。
 *
 * 为什么自己扫帧：会话日志是「一串独立可解的 zstd 帧」拼起来的（每批写入一帧）。
 * Node 24.21/24.22 的 `zlib.zstdDecompressSync` 只解第一帧就停，直接喂整份文件只能拿到
 * 开头几十行。这里按帧结构（magic + 帧头 + 块头）算出每帧边界，逐帧解压再拼起来；
 * 末尾写到一半的帧直接丢掉（下次刷新再读）。
 *
 * 增量：`start` 是上次读到的字节位置（一定是帧边界），只扫描它之后的新帧。
 */
import { zstdDecompressSync } from 'node:zlib'

const ZSTD_MAGIC = 0xFD2FB528

export interface FrameRange {
  start: number
  end: number
}

export interface ZstdScan {
  /** 结构完整的帧（绝对字节区间）。 */
  frames: FrameRange[]
  /** 最后一个完整帧的结束位置；没有完整帧时等于入参 start。 */
  end: number
}

/** 从 `start` 开始扫出所有结构完整的帧；末尾残缺帧不计入。 */
export function scanZstdFrames(buffer: Buffer, start = 0): ZstdScan {
  const frames: FrameRange[] = []
  let offset = start
  let lastEnd = start
  while (offset < buffer.length) {
    const frameStart = offset
    if (buffer.length - offset < 4) break
    if (buffer.readUInt32LE(offset) !== ZSTD_MAGIC) break
    offset += 4
    if (offset >= buffer.length) break
    const descriptor = buffer.readUInt8(offset)
    offset += 1
    if ((descriptor & 0x18) !== 0) break
    const contentSizeFlag = descriptor >>> 6
    const singleSegment = (descriptor & 0x20) !== 0
    const checksum = (descriptor & 0x04) !== 0
    const dictionaryFlag = descriptor & 0x03
    const dictionaryBytes = dictionaryFlag === 3 ? 4 : dictionaryFlag
    const contentSizeBytes = contentSizeFlag === 0 ? (singleSegment ? 1 : 0) : 1 << contentSizeFlag
    const remainingHeaderBytes = (singleSegment ? 0 : 1) + dictionaryBytes + contentSizeBytes
    if (buffer.length - offset < remainingHeaderBytes) break
    offset += remainingHeaderBytes

    let torn = false
    for (;;) {
      if (buffer.length - offset < 3) { torn = true; break }
      const blockHeader = buffer.readUIntLE(offset, 3)
      offset += 3
      const lastBlock = (blockHeader & 1) !== 0
      const blockType = (blockHeader >>> 1) & 0x03
      const blockSize = blockHeader >>> 3
      if (blockType === 0x03) { torn = true; break }
      const payloadBytes = blockType === 0x01 ? 1 : blockSize
      if (buffer.length - offset < payloadBytes) { torn = true; break }
      offset += payloadBytes
      if (lastBlock) break
    }
    if (torn) break
    if (checksum) {
      if (buffer.length - offset < 4) break
      offset += 4
    }
    frames.push({ start: frameStart, end: offset })
    lastEnd = offset
  }
  return { frames, end: lastEnd }
}

export interface DecompressOptions {
  /** 从哪个字节开始（上次读到的帧边界）。 */
  start?: number
  /** 只解最后这么多帧（大日志只取最近内容时用）。 */
  maxFrames?: number
}

/**
 * 把帧解压成文本，并给出「这次读到哪」。
 * @returns text 新解出来的文本；end 已消费到的字节位置（帧边界）
 */
export function decompressZstdFrames(buffer: Buffer, options: DecompressOptions = {}): { text: string; end: number } {
  const scan = scanZstdFrames(buffer, options.start ?? 0)
  const all = scan.frames
  const frames = options.maxFrames !== undefined && all.length > options.maxFrames
    ? all.slice(all.length - options.maxFrames)
    : all
  const parts: string[] = []
  for (const frame of frames) {
    try {
      parts.push(zstdDecompressSync(buffer.subarray(frame.start, frame.end)).toString('utf8'))
    } catch {
      // 单帧损坏就跳过它，不影响其它帧
    }
  }
  return { text: parts.join(''), end: scan.end }
}
