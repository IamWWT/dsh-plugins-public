import type { PageResult } from '../shared/contracts.ts'

export class RingBuffer<T> {
  private readonly limit: number
  private readonly items: T[] = []

  constructor(limit: number) {
    this.limit = Number.isFinite(limit) && limit >= 1 ? Math.floor(limit) : 1
  }

  get capacity(): number {
    return this.limit
  }

  get length(): number {
    return this.items.length
  }

  get full(): boolean {
    return this.items.length >= this.limit
  }

  push(item: T): void {
    this.items.push(item)
    while (this.items.length > this.limit) this.items.shift()
  }

  page(pageIdx: number, pageSize: number): PageResult<T> {
    const size = Number.isInteger(pageSize) && pageSize > 0 ? pageSize : 0
    const empty: PageResult<T> = { total: this.items.length, pageIdx: Number.isInteger(pageIdx) ? pageIdx : 0, pageSize: size, hasMore: false, items: [] }
    if (size === 0 || !Number.isInteger(pageIdx) || pageIdx < 0) return empty
    const total = this.items.length
    const start = pageIdx * size
    if (start >= total) return empty
    const end = Math.min(start + size, total)
    const items: T[] = []
    for (let index = total - 1 - start; index >= total - end; index -= 1) {
      const item = this.items[index]
      if (item !== undefined) items.push(item)
    }
    return { total, pageIdx, pageSize: size, hasMore: end < total, items }
  }

  clear(): void {
    this.items.length = 0
  }
}
