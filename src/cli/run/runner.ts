import pc from "picocolors"
import type { RunOptions, RunContext } from "./types"
import { createEventState, processEvents, serializeError } from "./events"
import { loadPluginConfig } from "../../plugin-config"
import { createServerConnection } from "./server-connection"
import { resolveSession } from "./session-resolver"
import { createJsonOutputManager } from "./json-output"
import { executeOnCompleteHook } from "./on-complete-hook"
import { resolveRunAgent } from "./agent-resolver"
import { resolveRunModel } from "./model-resolver"
import { pollForCompletion } from "./poll-for-completion"
import { loadAgentProfileColors } from "./agent-profile-colors"
import { suppressRunInput } from "./stdin-suppression"
import { createTimestampedStdoutController } from "./timestamp-output"
import { createCliPostHog, getPostHogDistinctId } from "../../shared/posthog"

export { resolveRunAgent }

const EVENT_PROCESSOR_SHUTDOWN_TIMEOUT_MS = 2_000

export async function waitForEventProcessorShutdown(
  eventProcessor: Promise<void>,
  timeoutMs = EVENT_PROCESSOR_SHUTDOWN_TIMEOUT_MS,
): Promise<void> {
  const completed = await Promise.race([
    eventProcessor.then(() => true),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(false), timeoutMs)),
  ])

  void completed
}

// [系统架构师]: 契约优先（Design by Contract）。run函数定义了CLI运行的边界接口，接收RunOptions契约，返回状态码。
export async function run(options: RunOptions): Promise<number> {
  // [全栈开发工程师]: 注入环境变量设定上下文。这种方式为后续的所有依赖（适配器）提供了全局的运行模式标识。
  process.env.OPENCODE_CLI_RUN_MODE = "true"
  process.env.OPENCODE_CLIENT = "run"

  // [产品经理]: 记录启动时间，这是后续计算性能指标（durationMs）并进行产品侧体验优化的基准数据。
  const startTime = Date.now()
  
  // [全栈开发工程师]: 对象解构并设置默认值。process.cwd() 完美适配 Mac 等 POSIX 系统的当前工作目录获取。
  const {
    message,
    directory = process.cwd(),
  } = options

  // [系统架构师]: 六边形架构的输出端口（Output Port）适配。根据配置决定是否使用结构化 JSON 适配器。
  const jsonManager = options.json ? createJsonOutputManager() : null
  
  // [全栈开发工程师]: 单一职责原则（SRP）。如果是 JSON 模式，将日志重定向到 stderr，确保 stdout 的 JSON 数据纯净，便于管道处理（如 Mac 上的 jq 工具）。
  if (jsonManager) jsonManager.redirectToStderr()
  
  // [产品经理]: 用户体验层面的降级处理。处理时间戳控制器的启停，确保在不同输出模式下呈现最合理的 UI 交互。
  const timestampOutput = options.json || options.timestamp === false
    ? null
    : createTimestampedStdoutController()
  timestampOutput?.enable()

  // [系统架构师]: 依赖注入与配置加载。这里从外部文件系统（适配器层）读取配置，并解析为领域层可用的 pluginConfig。
  const pluginConfig = loadPluginConfig(directory, { command: "run" })
  
  // [AI开发专家]: 策略模式（Strategy）。根据配置解析出当前任务最适合的 Agent（如 Sisyphus 或其它内置 Agent）。
  const resolvedAgent = resolveRunAgent(options, pluginConfig)
  
  // [全栈开发工程师]: 原生 Web API 的复用。使用 AbortController 管理整个生命周期的异步取消信号，防止内存泄漏。
  const abortController = new AbortController()

  // [产品经理]: 埋点与数据驱动。初始化 PostHog 遥测系统，用于分析用户在 Mac 等环境下的真实使用链路。
  const posthog = createCliPostHog()
  const distinctId = getPostHogDistinctId()
  try {
    posthog.trackActive(distinctId, "run_started")
  } catch {
    // telemetry failure is non-fatal, silently ignore
    // [系统架构师]: 容错设计。遥测系统作为外部依赖，其崩溃不应影响核心业务逻辑，符合健壮性原则。
  }
  try {
    // [产品经理]: 发送详细的 run_started 埋点。携带具体的 agent 类型、模型配置等元数据，用于后续的漏斗分析和 A/B 测试对比。
    posthog.capture({
      // [系统架构师]: 追踪用户在多端（如 Mac/Web）间的一致性身份，保证数据链条不断裂。
      distinctId,
      event: "run_started",
      properties: {
        command: "run",
        agent: resolvedAgent,
        // [全栈开发工程师]: 将 options 参数通过双非(!!)强制转换为布尔值，确保上报数据的类型严格性和存储空间最优化。
        has_model: !!options.model,
        has_session_id: !!options.sessionId,
      },
    })
  } catch {
    // telemetry failure is non-fatal, silently ignore
    // [全栈开发工程师]: 异常吞吐。作为六边形架构中的可选输出端口（Optional Output Port），埋点系统的失效绝不能阻塞核心代码执行流程，确保高可用性。
  }

  try {
    // [AI开发专家]: 解析 LLM 模型配置，确定系统将要调用的底层模型（如 Claude-3.5-Sonnet）。
    const resolvedModel = resolveRunModel(options.model)

    // [系统架构师]: 核心依赖倒置（DIP）。通过 createServerConnection 建立与后台 MCP 或 Agent 服务的通信连接。
    const { client, cleanup: serverCleanup } = await createServerConnection({
      port: options.port,
      attach: options.attach,
      signal: abortController.signal,
    })

    // [全栈开发工程师]: 闭包封装清理逻辑，符合 SRP，统一管理资源释放。
    const cleanup = () => {
      serverCleanup()
    }

    // [全栈开发工程师]: 针对 Mac/Unix 终端的输入流控制。挂起标准输入，防止用户误触影响 Agent 运行。
    const restoreInput = suppressRunInput()
    
    // [全栈开发工程师]: POSIX 信号处理机制。处理 Ctrl+C (SIGINT)，实现进程的优雅退出（Graceful Shutdown）。
    const handleSigint = () => {
      console.log(pc.yellow("\nInterrupted. Shutting down..."))
      restoreInput()
      cleanup()
      process.exit(130) // 130 是 POSIX 标准中 SIGINT 的退出码 (128 + 2)
    }

    process.on("SIGINT", handleSigint)

    try {
      // [系统架构师]: 建立会话上下文。将会话 ID、目录与当前 client 绑定，确立业务会话边界。
      const sessionID = await resolveSession({
        client,
        sessionId: options.sessionId,
        directory,
      })

      // [产品经理]: 在终端提供清晰的上下文指示，使用 pc.dim 弱化非核心信息，减少视觉噪音。
      console.log(pc.dim(`Session: ${sessionID}`))

      if (resolvedModel) {
        console.log(pc.dim(`Model: ${resolvedModel.providerID}/${resolvedModel.modelID}`))
      }

      // [系统架构师]: 构建领域层的核心上下文对象（Context），聚合了本次运行的所有必要依赖和状态。
      const ctx: RunContext = {
        client,
        sessionID,
        directory,
        abortController,
        verbose: options.verbose ?? false,
      }
      
      // [AI开发专家]: 基于事件驱动架构（EDA）。向底层 Agent 订阅事件流，准备接收推理状态、工具调用和输出。
      const events = await client.event.subscribe({ query: { directory } })
      const eventState = createEventState()
      eventState.agentColorsByName = await loadAgentProfileColors(client)
      
      // [全栈开发工程师]: 启动异步的事件处理器。捕获并吞掉异常是因为主流程由 pollForCompletion 阻塞控制，防止 Unhandled Promise Rejection。
      const eventProcessor = processEvents(ctx, events.stream, eventState).catch(
        () => {},
      )

      // [AI开发专家]: 触发大模型推理。发送初始 Prompt，并且禁用 question 工具，因为在非交互式的 run 模式下不应等待用户输入。
      await client.session.promptAsync({
        path: { id: sessionID },
        body: {
          agent: resolvedAgent,
          ...(resolvedModel ? { model: resolvedModel } : {}),
          tools: {
            question: false,
          },
          parts: [{ type: "text", text: message }],
        },
        query: { directory },
      })
      
      // [系统架构师]: 状态机轮询。挂起当前主协程，等待 Agent 事件流达到终态并返回退出码。
      const exitCode = await pollForCompletion(ctx, eventState, abortController)

      // [全栈开发工程师]: 任务完成，主动触发 Abort 信号切断所有未决的底层网络或流读取请求。
      abortController.abort()

      // [全栈开发工程师]: 等待事件队列排空并安全关闭处理器，保证数据一致性和日志完整性。
      await waitForEventProcessorShutdown(eventProcessor)
      cleanup()

      const durationMs = Date.now() - startTime

      // [系统架构师 & 产品经理]: 生命周期扩展点（开闭原则 OCP）。允许用户在配置中注入 onComplete 钩子，执行外部系统命令。
      if (options.onComplete) {
        await executeOnCompleteHook({
          command: options.onComplete,
          sessionId: sessionID,
          exitCode,
          durationMs,
          messageCount: eventState.messageCount,
        })
      }

      // [系统架构师]: 适配器模式收尾。如果是 JSON 模式，在此处统一发射完整的结构化结果。
      if (jsonManager) {
        jsonManager.emitResult({
          sessionId: sessionID,
          success: exitCode === 0,
          durationMs,
          messageCount: eventState.messageCount,
          summary: eventState.lastPartText.slice(0, 200) || "Run completed",
        })
      }

      // [产品经理]: 针对执行成功与失败进行细粒度的业务埋点，这是评估 Agent 解决率（Resolution Rate）的核心数据。
      if (exitCode === 0) {
        try {
          posthog.capture({
            distinctId,
            event: "run_completed",
            properties: {
              command: "run",
              agent: resolvedAgent,
              duration_ms: durationMs,
              message_count: eventState.messageCount,
            },
          })
        } catch {
          // telemetry failure is non-fatal, silently ignore
        }
      } else if (exitCode === 1) {
        try {
          posthog.capture({
            distinctId,
            event: "run_failed",
            properties: {
              command: "run",
              agent: resolvedAgent,
              exit_code: exitCode,
              duration_ms: durationMs,
            },
          })
        } catch {
          // telemetry failure is non-fatal, silently ignore
        }
      }

      return exitCode
    } catch (err) {
      // [全栈开发工程师]: 异常冒泡前的局部资源清理，防止内存/句柄泄漏。
      cleanup()
      throw err
    } finally {
      // [全栈开发工程师]: 恢复 Mac 终端的原始输入状态，并解绑 SIGINT 监听，保持环境纯净。
      process.removeListener("SIGINT", handleSigint)
      restoreInput()
    }
  } catch (err) {
    // [系统架构师]: 全局兜底异常处理（Global Fallback）。恢复所有被修改的全局系统状态。
    if (jsonManager) jsonManager.restore()
    timestampOutput?.restore()
    
    // [全栈开发工程师]: 识别由 AbortController 主动引发的中断错误，将其转化为标准的 POSIX 中断退出码 130。
    if (err instanceof Error && err.name === "AbortError") {
      return 130
    }
    try {
      // [产品经理]: 收集未捕获的致命异常，以便研发团队进行高优先级缺陷修复。
      posthog.captureException(err, distinctId)
    } catch {
      // telemetry failure is non-fatal, silently ignore
    }
    try {
      posthog.capture({
        distinctId,
        event: "run_failed",
        properties: {
          command: "run",
          agent: resolvedAgent,
          error: serializeError(err),
          duration_ms: Date.now() - startTime,
        },
      })
    } catch {
      // telemetry failure is non-fatal, silently ignore
    }
    // [全栈开发工程师]: 向终端输出标准错误流。
    console.error(pc.red(`Error: ${serializeError(err)}`))
    return 1
  } finally {
    // [系统架构师]: 确保在任何情况下（成功/失败/异常终止），外部依赖（PostHog 队列、stdout 控制器）都被正确刷新和销毁。
    try {
      await posthog.shutdown()
    } catch {
      // telemetry failure is non-fatal, silently ignore
    }
    timestampOutput?.restore()
  }
}
