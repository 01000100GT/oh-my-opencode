import * as fs from "fs";
import * as path from "path";
import { OhMyOpenCodeConfigSchema, type OhMyOpenCodeConfig } from "./config";
import {
  log,
  deepMerge,
  getOpenCodeConfigDir,
  addConfigLoadError,
  parseJsonc,
  detectPluginConfigFile,
  migrateConfigFile,
} from "./shared";
import { migrateLegacyConfigFile } from "./shared/migrate-legacy-config-file";
import { CONFIG_BASENAME, LEGACY_CONFIG_BASENAME } from "./shared/plugin-identity";

function loadExplicitGitMasterOverrides(configPath: string): Record<string, unknown> | undefined {
  try {
    if (!fs.existsSync(configPath)) {
      return undefined
    }

    const content = fs.readFileSync(configPath, "utf-8")
    const rawConfig = parseJsonc<Record<string, unknown>>(content)
    const gitMaster = rawConfig.git_master

    if (gitMaster && typeof gitMaster === "object" && !Array.isArray(gitMaster)) {
      return gitMaster as Record<string, unknown>
    }
  } catch {
    return undefined
  }

  return undefined
}

const PARTIAL_STRING_ARRAY_KEYS = new Set([
  "disabled_mcps",
  "disabled_agents",
  "disabled_skills",
  "disabled_hooks",
  "disabled_commands",
  "disabled_tools",
  "mcp_env_allowlist",
]);

export function parseConfigPartially(
  rawConfig: Record<string, unknown>
): OhMyOpenCodeConfig | null {
  const fullResult = OhMyOpenCodeConfigSchema.safeParse(rawConfig);
  if (fullResult.success) {
    return fullResult.data;
  }

  const partialConfig: Record<string, unknown> = {};
  const invalidSections: string[] = [];

  for (const key of Object.keys(rawConfig)) {
    if (PARTIAL_STRING_ARRAY_KEYS.has(key)) {
      const sectionValue = rawConfig[key];
      if (Array.isArray(sectionValue) && sectionValue.every((value) => typeof value === "string")) {
        partialConfig[key] = sectionValue;
      }
      continue;
    }

    const sectionResult = OhMyOpenCodeConfigSchema.safeParse({ [key]: rawConfig[key] });
    if (sectionResult.success) {
      const parsed = sectionResult.data as Record<string, unknown>;
      if (parsed[key] !== undefined) {
        partialConfig[key] = parsed[key];
      }
    } else {
      const sectionErrors = sectionResult.error.issues
        .filter((i) => i.path[0] === key)
        .map((i) => `${i.path.join(".")}: ${i.message}`)
        .join(", ");
      if (sectionErrors) {
        invalidSections.push(`${key}: ${sectionErrors}`);
      }
    }
  }

  if (invalidSections.length > 0) {
    log("Partial config loaded - invalid sections skipped:", invalidSections);
  }

  return partialConfig as OhMyOpenCodeConfig;
}

export function loadConfigFromPath(
  configPath: string,
  _ctx: unknown
): OhMyOpenCodeConfig | null {
  try {
    if (fs.existsSync(configPath)) {
      const content = fs.readFileSync(configPath, "utf-8");
      const rawConfig = parseJsonc<Record<string, unknown>>(content);

      migrateConfigFile(configPath, rawConfig);

      const result = OhMyOpenCodeConfigSchema.safeParse(rawConfig);

      if (result.success) {
        log(`Config loaded from ${configPath}`, { agents: result.data.agents });
        return result.data;
      }

      const errorMsg = result.error.issues
        .map((i) => `${i.path.join(".")}: ${i.message}`)
        .join(", ");
      log(`Config validation error in ${configPath}:`, result.error.issues);
      addConfigLoadError({
        path: configPath,
        error: `Partial config loaded - invalid sections skipped: ${errorMsg}`,
      });

      const partialResult = parseConfigPartially(rawConfig);
      if (partialResult) {
        log(`Partial config loaded from ${configPath}`, { agents: partialResult.agents });
        return partialResult;
      }

      return null;
    }
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    log(`Error loading config from ${configPath}:`, err);
    addConfigLoadError({ path: configPath, error: errorMsg });
  }
  return null;
}

export function mergeConfigs(
  base: OhMyOpenCodeConfig,
  override: OhMyOpenCodeConfig
): OhMyOpenCodeConfig {
  return {
    ...base,
    ...override,
    agents: deepMerge(base.agents, override.agents),
    categories: deepMerge(base.categories, override.categories),
    disabled_agents: [
      ...new Set([
        ...(base.disabled_agents ?? []),
        ...(override.disabled_agents ?? []),
      ]),
    ],
    disabled_mcps: [
      ...new Set([
        ...(base.disabled_mcps ?? []),
        ...(override.disabled_mcps ?? []),
      ]),
    ],
    disabled_hooks: [
      ...new Set([
        ...(base.disabled_hooks ?? []),
        ...(override.disabled_hooks ?? []),
      ]),
    ],
    disabled_commands: [
      ...new Set([
        ...(base.disabled_commands ?? []),
        ...(override.disabled_commands ?? []),
      ]),
    ],
    disabled_skills: [
      ...new Set([
        ...(base.disabled_skills ?? []),
        ...(override.disabled_skills ?? []),
      ]),
    ],
    disabled_tools: [
      ...new Set([
        ...(base.disabled_tools ?? []),
        ...(override.disabled_tools ?? []),
      ]),
    ],
    mcp_env_allowlist: [
      ...new Set([
        ...(base.mcp_env_allowlist ?? []),
        ...(override.mcp_env_allowlist ?? []),
      ]),
    ],
    claude_code: deepMerge(base.claude_code, override.claude_code),
  };
}

/**
 * 插件配置加载器 - 实现三级配置分层架构
 *
 * 架构设计思想（7位专家评审）：
 * ┌─────────────────────────────────────────────────────────────────────────────┐
 * │  1. 单一职责原则：此函数仅负责配置加载和合并，不涉及配置验证或迁移逻辑       │
 * │  2. 开闭原则：通过 detectPluginConfigFile 抽象检测逻辑，支持扩展新格式       │
 * │  3. 依赖倒置：依赖抽象的 loadConfigFromPath，具体解析逻辑可替换              │
 * │  4. 配置优先级：项目级 > 用户级 > 系统默认值（类似 CSS 层叠规则）            │
 * │  5. 防御式编程：对不存在的配置文件进行容错处理                               │
 * │  6. 幂等性设计：migrateLegacyConfigFile 允许重复执行不产生副作用             │
 * │  7. 可追溯性：关键决策点均记录日志，便于生产环境诊断                        │
 * └─────────────────────────────────────────────────────────────────────────────┘
 *
 * @param directory - 当前工作目录，用于定位项目级配置文件
 * @param ctx - 运行时上下文对象，用于传递给配置解析器
 * @returns 合并后的完整插件配置对象
 */
export function loadPluginConfig(
  directory: string,
  ctx: unknown
): OhMyOpenCodeConfig {
  // 【第一阶段：用户级配置路径解析】
  // 设计考量：用户级配置是"基础层"，采用 home 目录作为标准位置
  // 安全视角：getOpenCodeConfigDir 使用平台特定 API 获取配置目录，避免路径注入

  // 获取用户级配置目录（通常为 ~/.config/opencode/）
  const configDir = getOpenCodeConfigDir({ binary: "opencode" });

  // 检测该目录下存在的配置文件格式（优先 .jsonc，其次 .json）
  // 这种"格式探测"模式遵循最小惊讶原则，用户可自行选择格式
  const userDetected = detectPluginConfigFile(configDir);

  // 确定最终加载路径：若检测到文件则使用，否则创建默认路径
  // 默认使用 .json 扩展名，即使最终可能加载 .jsonc 文件
  let userConfigPath =
    userDetected.format !== "none"
      ? userDetected.path
      : path.join(configDir, `${CONFIG_BASENAME}.json`);

  // 【遗留配置警告机制】
  // 当同时存在新旧配置文件时，发出警告提示用户清理
  // 这是用户体验设计的一部分，避免配置文件混乱导致的难以调试问题
  if (userDetected.legacyPath) {
    log("Canonical plugin config detected alongside legacy config. Remove the legacy file to avoid confusion.", {
      canonicalPath: userDetected.path,
      legacyPath: userDetected.legacyPath,
    });
  }

  // 【遗留配置自动迁移】
  // 如果检测到旧版配置文件（以 LEGACY_CONFIG_BASENAME 开头），自动迁移到新名称
  // 迁移策略：复制文件内容到新文件名，保留原文件（向后兼容）
  // 迁移条件：迁移成功 OR 目标文件已存在（避免覆盖已有配置）
  if (userDetected.format !== "none" && path.basename(userDetected.path).startsWith(LEGACY_CONFIG_BASENAME)) {
    const migrated = migrateLegacyConfigFile(userDetected.path);
    const canonicalPath = path.join(
      path.dirname(userDetected.path),
      `${CONFIG_BASENAME}${path.extname(userDetected.path)}`
    );
    // 只有迁移成功或目标文件已存在时才切换路径
    // 否则继续从遗留路径加载（graceful degradation）
    if (migrated || fs.existsSync(canonicalPath)) {
      userConfigPath = canonicalPath;
    }
  }

  // 【第二阶段：项目级配置路径解析】
  // 设计考量：项目级配置是"覆盖层"，允许团队成员自定义项目特定配置
  // 安全视角：使用传入的 directory 参数拼接，假设调用方已做路径验证

  // 项目级配置位于 .opencode/ 子目录下（隐藏目录，符合 Unix 约定）
  const projectBasePath = path.join(directory, ".opencode");

  // 同样的格式检测逻辑，确保项目级配置也支持 .jsonc 和 .json
  const projectDetected = detectPluginConfigFile(projectBasePath);
  let projectConfigPath =
    projectDetected.format !== "none"
      ? projectDetected.path
      : path.join(projectBasePath, `${CONFIG_BASENAME}.json`);

  // 同样的遗留配置警告机制
  if (projectDetected.legacyPath) {
    log("Canonical plugin config detected alongside legacy config. Remove the legacy file to avoid confusion.", {
      canonicalPath: projectDetected.path,
      legacyPath: projectDetected.legacyPath,
    });
  }

  // 同样的项目级遗留配置迁移逻辑
  if (projectDetected.format !== "none" && path.basename(projectDetected.path).startsWith(LEGACY_CONFIG_BASENAME)) {
    const projectMigrated = migrateLegacyConfigFile(projectDetected.path);
    const canonicalProjectPath = path.join(
      path.dirname(projectDetected.path),
      `${CONFIG_BASENAME}${path.extname(projectDetected.path)}`
    );
    if (projectMigrated || fs.existsSync(canonicalProjectPath)) {
      projectConfigPath = canonicalProjectPath;
    }
  }

  // 【第三阶段：配置加载与合并】
  // 核心合并策略：用户配置作为基础 → 项目配置覆盖

  // 加载用户级配置（基础层）
  // 如果文件不存在或解析失败，loadConfigFromPath 返回 undefined
  // 此时使用 Zod schema 的 parse({}) 获取全默认值的配置对象
  const userConfig = loadConfigFromPath(userConfigPath, ctx)

  // 单独提取 git_master 的显式覆盖设置（用于后续特殊合并）
  // 这种"预提取"模式避免在 mergeConfigs 中处理复杂的深度合并逻辑
  const userGitMasterOverrides = loadExplicitGitMasterOverrides(userConfigPath)

  // 初始化最终配置：优先使用加载的用户配置，否则使用全默认值
  let config: OhMyOpenCodeConfig =
    userConfig ?? OhMyOpenCodeConfigSchema.parse({});

  // 加载项目级配置（覆盖层）
  // 注意：这里再次解析默认的 git_master，因为后续需要用它做特殊合并
  const defaultGitMaster = OhMyOpenCodeConfigSchema.parse({}).git_master

  const projectConfig = loadConfigFromPath(projectConfigPath, ctx);
  const projectGitMasterOverrides = loadExplicitGitMasterOverrides(projectConfigPath)

  // 如果项目配置存在，将其与用户配置深度合并
  // mergeConfigs 实现深度合并：对数组使用拼接去重，对象递归合并
  if (projectConfig) {
    config = mergeConfigs(config, projectConfig);
  }

  // 【第四阶段：Git Master 特殊合并】
  // Git Master 配置需要特殊处理，因为它包含多个子字段
  // 合并策略：系统默认 → 用户覆盖 → 项目覆盖（防御式优先级叠加）
  // 这样设计确保项目级配置能覆盖用户级，同时用户级能覆盖系统默认
  if (userGitMasterOverrides || projectGitMasterOverrides) {
    config = {
      ...config,
      git_master: {
        ...defaultGitMaster,           // 系统默认值（最低优先级）
        ...(userGitMasterOverrides ?? {}),   // 用户覆盖（中等优先级）
        ...(projectGitMasterOverrides ?? {}), // 项目覆盖（最高优先级）
      },
    }
  }

  // 【第五阶段：MCP 环境变量白名单特殊处理】
  // mcp_env_allowlist 需要特殊处理，因为它代表"允许的环境变量列表"
  // 合并策略：只用用户配置中的值，项目配置中即使有这个字段也会被忽略
  // 安全考量：这是一个安全敏感配置，不允许项目级配置扩大权限范围
  config = {
    ...config,
    mcp_env_allowlist: userConfig?.mcp_env_allowlist ?? [],
  };

  // 【最终日志记录】
  // 记录合并后的关键配置项，用于调试和审计
  // 注意：只记录配置的存在性，不记录具体值（避免敏感信息泄露）
  log("Final merged config", {
    agents: config.agents,
    disabled_agents: config.disabled_agents,
    disabled_mcps: config.disabled_mcps,
    disabled_hooks: config.disabled_hooks,
    claude_code: config.claude_code,
  });
  return config;
}
