import { initConfigContext } from "./cli/config-manager/config-context"
import type { Plugin } from "@opencode-ai/plugin"

import type { HookName } from "./config"

import { createHooks } from "./create-hooks"
import { createManagers } from "./create-managers"
import { createRuntimeTmuxConfig, isTmuxIntegrationEnabled } from "./create-runtime-tmux-config"
import { createTools } from "./create-tools"
import { initializeOpenClaw } from "./openclaw"
import { createPluginInterface } from "./plugin-interface"
import { createPluginDispose, type PluginDispose } from "./plugin-dispose"

import { loadPluginConfig } from "./plugin-config"
import { createModelCacheState } from "./plugin-state"
import { createFirstMessageVariantGate } from "./shared/first-message-variant"
import { injectServerAuthIntoClient, log, logLegacyPluginStartupWarning } from "./shared"
import { detectExternalSkillPlugin, getSkillPluginConflictWarning } from "./shared/external-plugin-detector"
import { startBackgroundCheck as startTmuxCheck } from "./tools/interactive-bash"
import { lspManager } from "./tools/lsp/client"
import { createPluginPostHog, getPostHogDistinctId } from "./shared/posthog"

let activePluginDispose: PluginDispose | null = null

/**
 * 插件主入口函数 - 实现五阶段初始化架构
 *
 * 架构设计思想（7位专家评审）：
 * ┌─────────────────────────────────────────────────────────────────────────────┐
 * │  1. 单一职责：每个 create* 函数负责创建一个关注点，入口函数负责编排           │
 * │  2. 依赖注入：组件通过参数传入，而非自行创建，实现松耦合                     │
 * │  3. 工厂模式：createManagers/createTools/createHooks 都是工厂函数           │
 * │  4. 幂等性设计：activePluginDispose 机制确保插件可重复加载/卸载             │
 * │  5. 容错设计：遥测失败 non-fatal，不阻塞插件初始化                          │
 * │  6. 生命周期管理：dispose 函数集合所有清理逻辑                             │
 * │  7. 可扩展性：experimental.session.compacting 作为插件返回的一部分         │
 * └─────────────────────────────────────────────────────────────────────────────┘
 *
 * 初始化流程图：
 * ┌──────────────────────────────────────────────────────────────────────────────┐
 * │  阶段1: 初始化     →  阶段2: 配置加载  →  阶段3: 遥测    →  阶段4: 外部集成 │
 * │  ├── 配置上下文    │  ├── 加载配置    │  ├── PostHog    │  ├── OpenClaw   │
 * │  ├── 启动日志      │  ├── Zod验证    │  ├── 追踪事件   │  ├── Tmux检查   │
 * │  ├── 冲突检测      │  └── 合并层级   │  └── 容错忽略   │  └── 启动检查   │
 * │  └── 认证注入      │                 │                │                  │
 * │                     ▼                 ▼                ▼                  │
 * │  阶段5: 组件创建   ←───────────────────────────────────────────────────────│
 * │  ├── createManagers()    [Managers: Tmux/Background/SkillMcp/Config]      │
 * │  ├── createTools()        [Tools: 26个工具 + Skill解析]                     │
 * │  ├── createHooks()        [Hooks: 52个钩子]                                │
 * │  └── createPluginInterface()  [组装最终接口]                               │
 * └──────────────────────────────────────────────────────────────────────────────┘
 *
 * @param ctx - OpenCode 插件上下文，包含 directory、client 等运行时信息
 * @returns 插件接口对象，包含名称、处理器和实验性钩子
 */
const OhMyOpenCodePlugin: Plugin = async (ctx) => {
  // 【阶段1：初始化 - 前置准备】

  // 初始化配置上下文（设置二进制名称和路径解析基础）
  // 这是配置系统的基础，为后续所有配置操作提供平台特定路径解析能力
  initConfigContext("opencode", null)

  // 记录插件加载入口日志，用于调试和问题诊断
  // 注意：日志输出到 /tmp/oh-my-opencode.log，不输出到 stdout
  log("[OhMyOpenCodePlugin] ENTRY - plugin loading", {
    directory: ctx.directory,
  })

  // 检查并警告是否有遗留的旧版插件同时启用（可能造成冲突）
  logLegacyPluginStartupWarning()

  // 检测是否有外部 skill 插件与本插件冲突
  // 冲突场景：用户可能同时安装了 oh-my-opencode 和另一个 skill 插件
  const skillPluginCheck = detectExternalSkillPlugin(ctx.directory)
  if (skillPluginCheck.detected && skillPluginCheck.pluginName) {
    // 发现冲突时通过 console.warn 输出警告（区别于 log 的文件日志）
    console.warn(getSkillPluginConflictWarning(skillPluginCheck.pluginName))
  }

  // 将服务器端认证信息注入到客户端连接中
  // 这是双向认证机制的一部分，确保客户端能代表服务器执行操作
  injectServerAuthIntoClient(ctx.client)

  // 清理前一个插件实例的资源（如果存在）
  // 这是实现插件热重载的关键：加载新插件前先卸载旧插件
  // 使用可选链是因为首次加载时 activePluginDispose 为 null
  await activePluginDispose?.()

  // 【阶段2：配置加载 - 核心数据准备】

  // 加载并合并插件配置（用户级 + 项目级 + 默认值）
  // 这是整个插件的"宪法"，决定所有后续组件的行为
  const pluginConfig = loadPluginConfig(ctx.directory, ctx)

  // 【阶段3：遥测 - 使用统计（容错设计）】

  // 创建 PostHog 实例用于产品分析
  // PostHog 是自托管的分析平台，保护用户隐私
  const posthog = createPluginPostHog()

  // 获取设备的唯一标识符（用于聚合分析）
  const distinctId = getPostHogDistinctId()

  // 追踪插件被"激活"的事件（用户首次启动插件）
  // 注意：这里使用 try-catch 包裹，因为遥测失败是 non-fatal 的
  // 设计原则：遥测系统的故障不能影响核心功能
  try {
    posthog.trackActive(distinctId, "plugin_loaded")
  } catch {
    // telemetry failure is non-fatal, silently ignore
  }

  // 捕获插件加载的详细事件（包含配置属性）
  // 遥测数据用于产品决策，如：多少用户使用 OpenClaw？多少用户启用 Tmux？
  try {
    posthog.capture({
      distinctId,
      event: "plugin_loaded",
      properties: {
        entry_point: "plugin",     // 区分插件加载 vs 其他入口点
        has_openclaw: !!pluginConfig.openclaw,  // 双感叹号转布尔
        tmux_enabled: isTmuxIntegrationEnabled(pluginConfig),
      },
    })
  } catch {
    // telemetry failure is non-fatal, silently ignore
  }

  // 【阶段4：外部集成初始化】

  // 如果用户配置了 OpenClaw（外部通知系统），则初始化它
  // OpenClaw 支持 Discord/Telegram/webhook 等多种通知渠道
  if (pluginConfig.openclaw) {
    await initializeOpenClaw(pluginConfig.openclaw)
  }

  // 检查是否启用了 Tmux 集成
  // Tmux 集成允许插件在远程 tmux 会话中运行命令
  const tmuxIntegrationEnabled = isTmuxIntegrationEnabled(pluginConfig)
  if (tmuxIntegrationEnabled) {
    // 启动 Tmux 健康检查（后台运行，检测 tmux 会话是否存活）
    startTmuxCheck()
  }

  // 【阶段5：组件工厂创建 - 依赖注入编排】

  // 从配置中解析被禁用的钩子列表
  // 使用 Set 数据结构实现 O(1) 的查找性能
  const disabledHooks = new Set(pluginConfig.disabled_hooks ?? [])

  // 创建钩子启用检查器（闭包函数）
  // 这种设计将"禁用列表"与"检查逻辑"封装在一起
  const isHookEnabled = (hookName: HookName): boolean => !disabledHooks.has(hookName)

  // 实验性功能标志：是否使用"安全钩子创建"模式
  // safe_hook_creation = true 时，钩子创建失败不会导致整个插件加载失败
  const safeHookEnabled = pluginConfig.experimental?.safe_hook_creation ?? true

  // 创建首次消息变体门控（用于 AI 模型选择策略）
  // 这是一个专家系统，根据上下文决定使用哪个模型变体
  const firstMessageVariantGate = createFirstMessageVariantGate()

  // 创建运行时 Tmux 配置（根据用户配置生成 tmux.conf 内容）
  // 注意：这是配置生成，不是实际创建 tmux 会话
  const tmuxConfig = createRuntimeTmuxConfig(pluginConfig)

  // 创建模型缓存状态管理器
  // 用于缓存模型的 token 限额和能力信息，减少 API 调用
  const modelCacheState = createModelCacheState()

  // 【第一批组件：Manager 层】
  // Manager 是"服务容器"，管理着插件的各类后台服务生命周期
  // 依赖关系：ctx → pluginConfig → tmuxConfig → modelCacheState
  const managers = createManagers({
    ctx,
    pluginConfig,
    tmuxConfig,
    modelCacheState,
    // 是否启用后台通知钩子（后台任务完成时通知用户）
    backgroundNotificationHookEnabled: isHookEnabled("background-notification"),
  })

  // 【第二批组件：Tools 层】
  // Tools 是插件暴露给 AI 模型调用的"武器库"
  // 包含 26 个工具 + Skill 定义解析
  const toolsResult = await createTools({
    ctx,
    pluginConfig,
    managers,
  })

  // 【第三批组件：Hooks 层】
  // Hooks 是插件的事件监听器，监听 AI 模型运行时的各个阶段
  // 包含 52 个钩子，分为 Core(43) + Continuation(7) + Skill(2)
  const hooks = createHooks({
    ctx,
    pluginConfig,
    modelCacheState,
    backgroundManager: managers.backgroundManager,
    isHookEnabled,
    safeHookEnabled,
    mergedSkills: toolsResult.mergedSkills,
    availableSkills: toolsResult.availableSkills,
  })

  // 【清理函数创建】
  // 收集所有需要清理的资源，注册到统一的 dispose 函数
  // 这样当插件卸载时，可以一次性清理所有资源
  const dispose = createPluginDispose({
    backgroundManager: managers.backgroundManager,
    skillMcpManager: managers.skillMcpManager,
    lspManager,
    disposeHooks: hooks.disposeHooks,
  })

  // 【最终组装：插件接口创建】
  // 将所有组件组装成 OpenCode 期望的插件接口格式
  // 这是"门面模式"的体现：隐藏内部复杂度，对外提供统一接口
  const pluginInterface = createPluginInterface({
    ctx,
    pluginConfig,
    firstMessageVariantGate,
    managers,
    hooks,
    tools: toolsResult.filteredTools,
  })

  // 【资源清理注册】
  // 保存 dispose 函数，以便下次插件加载时调用清理
  // 这是实现插件"热重载"的关键机制
  activePluginDispose = dispose

  // 【返回插件对象】
  // OpenCode 插件接口规范要求返回 name 和各种处理器
  // name 使用 "oh-my-openagent" 是因为插件处于双包过渡期
  return {
    name: "oh-my-openagent",
    ...pluginInterface,  // 展开所有处理器（config、tool、chat.message 等）

    // 【实验性钩子：会话压缩】
    // 当 AI 模型上下文接近上限时，会触发会话压缩
    // 此钩子负责在压缩前保存关键上下文和待办事项
    "experimental.session.compacting": async (
      _input: { sessionID: string },
      output: { context: string[] },
    ): Promise<void> => {
      // 捕获当前会话的上下文状态（用于恢复）
      await hooks.compactionContextInjector?.capture(_input.sessionID)
      // 捕获当前会话的待办事项（用于恢复）
      await hooks.compactionTodoPreserver?.capture(_input.sessionID)
      // 调用 Claude Code 内置的压缩钩子（如果存在）
      await hooks.claudeCodeHooks?.["experimental.session.compacting"]?.(
        _input,
        output,
      )
      // 将捕获的上下文注入到压缩后的输出中
      if (hooks.compactionContextInjector) {
        output.context.push(hooks.compactionContextInjector.inject(_input.sessionID))
      }
    },
  }
}

export default OhMyOpenCodePlugin

export type {
  OhMyOpenCodeConfig,
  AgentName,
  AgentOverrideConfig,
  AgentOverrides,
  McpName,
  HookName,
  BuiltinCommandName,
} from "./config"

export type { ConfigLoadError } from "./shared/config-errors"
