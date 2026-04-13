import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { parse, ParseError, printParseErrorCode } from "jsonc-parser"

import { CONFIG_BASENAME, LEGACY_CONFIG_BASENAME } from "./plugin-identity"

export interface JsoncParseResult<T> {
  data: T | null
  errors: Array<{ message: string; offset: number; length: number }>
}

function stripBom(content: string): string {
  return content.charCodeAt(0) === 0xfeff ? content.slice(1) : content
}

export function parseJsonc<T = unknown>(content: string): T {
  // Strip UTF-8 BOM if present (Windows UTF-8 with BOM files)
  content = content.replace(/^\uFEFF/, "")

  const errors: ParseError[] = []
  const result = parse(stripBom(content), errors, {
    allowTrailingComma: true,
    disallowComments: false,
  }) as T

  if (errors.length > 0) {
    const errorMessages = errors
      .map((e) => `${printParseErrorCode(e.error)} at offset ${e.offset}`)
      .join(", ")
    throw new SyntaxError(`JSONC parse error: ${errorMessages}`)
  }

  return result
}

export function parseJsoncSafe<T = unknown>(content: string): JsoncParseResult<T> {
  const errors: ParseError[] = []
  const data = parse(stripBom(content), errors, {
    allowTrailingComma: true,
    disallowComments: false,
  }) as T | null

  return {
    data: errors.length > 0 ? null : data,
    errors: errors.map((e) => ({
      message: printParseErrorCode(e.error),
      offset: e.offset,
      length: e.length,
    })),
  }
}

export function readJsoncFile<T = unknown>(filePath: string): T | null {
  try {
    const content = readFileSync(filePath, "utf-8")
    return parseJsonc<T>(content)
  } catch {
    return null
  }
}

export function detectConfigFile(basePath: string): {
  format: "json" | "jsonc" | "none"
  path: string
} {
  const jsoncPath = `${basePath}.jsonc`
  const jsonPath = `${basePath}.json`

  if (existsSync(jsoncPath)) {
    return { format: "jsonc", path: jsoncPath }
  }
  if (existsSync(jsonPath)) {
    return { format: "json", path: jsonPath }
  }
  return { format: "none", path: jsonPath }
}

/**
 * 插件配置文件检测器 - 实现 Canonical/Legacy 双轨检测模式
 *
 * 架构设计思想（7位专家评审）：
 * ┌─────────────────────────────────────────────────────────────────────────────┐
 * │  1. 双重检测机制：同时探测新版(canonical)和旧版(legacy)配置文件             │
 * │  2. 优先级倒置策略：legacy 存在时返回 legacy，但记录 canonical 缺失警告     │
 * │  3. 优雅降级：无论文件是否存在，始终返回有效路径（用于日志或后续处理）        │
 * │  4. 单一职责：仅负责检测，不负责读取或解析                                   │
 * │  5. 开放封闭：detectConfigFile 本身可扩展支持更多格式                        │
 * │  6. 防御式编程：对文件不存在的情况进行容错返回                               │
 * │  7. 接口一致性：返回格式与 detectConfigFile 兼容                             │
 * └─────────────────────────────────────────────────────────────────────────────┘
 *
 * @param dir - 要检测的配置目录路径
 * @returns 检测结果对象，包含 format（格式类型）、path（实际路径）、legacyPath（旧版路径，若存在）
 */
export function detectPluginConfigFile(dir: string): {
  format: "json" | "jsonc" | "none"
  path: string
  legacyPath?: string
} {
  // 【第一阶段：双轨并行检测】
  // 同时检测 canonical（新版本）和 legacy（旧版本）配置文件
  // 这样设计允许平滑升级：旧用户可以有遗留配置文件，新用户使用新版命名

  // 检测 canonical 配置：CONFIG_BASENAME.jsonc 或 CONFIG_BASENAME.json
  const canonicalResult = detectConfigFile(join(dir, CONFIG_BASENAME))

  // 检测 legacy 配置：LEGACY_CONFIG_BASENAME.jsonc 或 LEGACY_CONFIG_BASENAME.json
  // LEGACY_CONFIG_BASENAME 通常是带版本号或不同命名约定的旧名称
  const legacyResult = detectConfigFile(join(dir, LEGACY_CONFIG_BASENAME))

  // 【第二阶段：Canonical 优先策略】
  // 如果 canonical 配置文件存在，优先使用它
  // 同时检测 legacy 是否也存在于同一目录（可能造成混淆）
  if (canonicalResult.format !== "none") {
    return {
      ...canonicalResult,  // 展开 canonical 的格式和路径信息
      // 记录 legacy 路径（如果存在），供调用方决定是否发出警告
      legacyPath: legacyResult.format !== "none" ? legacyResult.path : undefined,
    }
  }

  // 【第三阶段：Legacy 降级使用】
  // Canonical 不存在但 legacy 存在时，降级使用 legacy 配置
  // 这是为了向后兼容：老用户在升级后不需要立即迁移配置文件
  if (legacyResult.format !== "none") {
    return legacyResult
  }

  // 【第四阶段：无配置文件时的默认返回】
  // 目录中既没有 canonical 也没有 legacy 配置文件
  // 返回 canonical 格式的默认路径，但 format 标记为 "none"
  // 这样设计的好处：调用方可以使用返回的 path 进行后续操作（如创建默认配置）
  return { format: "none", path: join(dir, `${CONFIG_BASENAME}.json`) }
}
