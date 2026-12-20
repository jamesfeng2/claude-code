import { LRUCache } from 'lru-cache'
import { normalize } from 'path'

/**

const cache = createFileStateCacheWithSizeLimit(100)

// Empty cache
cache.size // 0

// Fully read file
cache.set('/project/src/app.ts', {
  content: 'export const version = 1\n',
  timestamp: 1730000000000,
  offset: undefined,
  limit: undefined,
})

// Partial view from auto-injection.
// `content` stores the raw disk content, even if the model saw only part of it.
cache.set('/project/CLAUDE.md', {
  content: '# Instructions\n<!-- internal note -->\nUse TypeScript.',
  timestamp: 1730000001000,
  offset: undefined,
  limit: undefined,
  isPartialView: true,
})

cache.get('/project/src/app.ts') // FileState, or undefined if not cached
cache.has('/project/CLAUDE.md')   // true
cache.size                       // 2

*/

export type FileState = {
  content: string
  timestamp: number
  offset: number | undefined
  limit: number | undefined
  // True when this entry was populated by auto-injection (e.g. CLAUDE.md) and
  // the injected content did not match disk (stripped HTML comments, stripped
  // frontmatter, truncated MEMORY.md). The model has only seen a partial view;
  // Edit/Write must require an explicit Read first. `content` here holds the
  // RAW disk bytes (for getChangedFiles diffing), not what the model saw.
  isPartialView?: boolean
}

// Default max entries for read file state caches
export const READ_FILE_STATE_CACHE_SIZE = 100

// Default size limit for file state caches (25MB)
// This prevents unbounded memory growth from large file contents
const DEFAULT_MAX_CACHE_SIZE_BYTES = 25 * 1024 * 1024

/**
 * A file state cache that normalizes all path keys before access.
 * This ensures consistent cache hits regardless of whether callers pass
 * relative vs absolute paths with redundant segments (e.g. /foo/../bar)
 * or mixed path separators on Windows (/ vs \).
 */
export class FileStateCache {
  private cache: LRUCache<string, FileState>

  constructor(maxEntries: number, maxSizeBytes: number) {
    this.cache = new LRUCache<string, FileState>({
      max: maxEntries,
      maxSize: maxSizeBytes,
      sizeCalculation: value => Math.max(1, Buffer.byteLength(value.content)),
    })
  }

  get(key: string): FileState | undefined {
    return this.cache.get(normalize(key))
  }

  set(key: string, value: FileState): this {
    this.cache.set(normalize(key), value)
    return this
  }

  has(key: string): boolean {
    return this.cache.has(normalize(key))
  }

  delete(key: string): boolean {
    return this.cache.delete(normalize(key))
  }

  clear(): void {
    this.cache.clear()
  }

  get size(): number {
    return this.cache.size
  }

  get max(): number {
    return this.cache.max
  }

  get maxSize(): number {
    return this.cache.maxSize
  }

  get calculatedSize(): number {
    return this.cache.calculatedSize
  }

  keys(): Generator<string> {
    return this.cache.keys()
  }

  entries(): Generator<[string, FileState]> {
    return this.cache.entries()
  }

  dump(): ReturnType<LRUCache<string, FileState>['dump']> {
    return this.cache.dump()
  }

  load(entries: ReturnType<LRUCache<string, FileState>['dump']>): void {
    this.cache.load(entries)
  }
}

/**
 * Factory function to create a size-limited FileStateCache.
 * Uses LRUCache's built-in size-based eviction to prevent memory bloat.
 * Note: Images are not cached (see FileReadTool) so size limit is mainly
 * for large text files, notebooks, and other editable content.
 
  call it when setting up a bounded cache for their work
   by the MCP entrypoint, CLI printing, query helpers, and the Agent tool.
 */
export function createFileStateCacheWithSizeLimit(
  maxEntries: number,
  maxSizeBytes: number = DEFAULT_MAX_CACHE_SIZE_BYTES,
): FileStateCache {
  return new FileStateCache(maxEntries, maxSizeBytes)
}

// Helper function to convert cache to object (used by compact.ts)
export function cacheToObject(
  cache: FileStateCache,
): Record<string, FileState> {
  return Object.fromEntries(cache.entries())
}

// Helper function to get all keys from cache (used by several components)
export function cacheKeys(cache: FileStateCache): string[] {
  return Array.from(cache.keys())
}

// Helper function to clone a FileStateCache
// Preserves size limit configuration from the source cache
export function cloneFileStateCache(cache: FileStateCache): FileStateCache {
  const cloned = createFileStateCacheWithSizeLimit(cache.max, cache.maxSize)
  cloned.load(cache.dump())
  return cloned
}

// Merge two file state caches, with more recent entries (by timestamp) overriding older ones
// src/cli/print.ts merges readFileState with pendingSeeds
// src/services/PromptSuggestion/speculation.ts merges caches into readFileState.current
export function mergeFileStateCaches(
  first: FileStateCache,
  second: FileStateCache,
): FileStateCache {
  const merged = cloneFileStateCache(first)
  for (const [filePath, fileState] of second.entries()) {
    const existing = merged.get(filePath)
    // Only override if the new entry is more recent
    if (!existing || fileState.timestamp > existing.timestamp) {
      merged.set(filePath, fileState)
    }
  }
  return merged
}

/**
const first = createFileStateCacheWithSizeLimit(10)
first.set('/src/app.ts', {
  content: 'version 1',
  timestamp: 100,
  offset: undefined,
  limit: undefined,
})
first.set('/src/old.ts', {
  content: 'keep this',
  timestamp: 200,
  offset: undefined,
  limit: undefined,
})

const second = createFileStateCacheWithSizeLimit(10)
second.set('/src/app.ts', {
  content: 'version 2',
  timestamp: 300, // newer, so this replaces first's entry
  offset: undefined,
  limit: undefined,
})
second.set('/src/old.ts', {
  content: 'older copy',
  timestamp: 150, // older, so it is ignored
  offset: undefined,
  limit: undefined,
})
second.set('/src/new.ts', {
  content: 'new file',
  timestamp: 250, // only in second, so it is added
  offset: undefined,
  limit: undefined,
})

const merged = mergeFileStateCaches(first, second)
*/
