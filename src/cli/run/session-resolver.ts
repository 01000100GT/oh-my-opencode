import pc from "picocolors"
import { PUBLISHED_PACKAGE_NAME } from "../../shared"
import type { OpencodeClient } from "./types"
import { serializeError } from "./events"

const SESSION_CREATE_MAX_RETRIES = 3
const SESSION_CREATE_RETRY_DELAY_MS = 1000

// [系统架构师]: 契约优先（Design by Contract）。明确定义了输入参数的 Interface，`resolveSession` 的职责是“保证返回一个可用的会话 ID”，符合单一职责原则（SRP）。
export async function resolveSession(options: {
  // [全栈开发工程师]: 依赖注入（DI）。将 `OpencodeClient` 作为参数传入，而不是在函数内部实例化，实现了与底层网络调用的解耦（依赖倒置原则 DIP）。
  client: OpencodeClient
  sessionId?: string
  directory: string
}): Promise<string> {
  const { client, sessionId, directory } = options

  // [AI开发专家]: 场景分支处理。如果用户显式提供了会话 ID，则进行“会话恢复/继续”逻辑，而不是创建新会话。
  if (sessionId) {
    // [全栈开发工程师]: 适配器模式（Adapter）。通过 `client.session.get` 端口验证传入 ID 在服务端（如 MCP/Agent 服务）是否真实有效。
    const res = await client.session.get({
      path: { id: sessionId },
      query: { directory },
    })
    // [系统架构师]: 快速失败（Fail-fast）。一旦发现会话不存在或发生错误，立即抛出异常，防止无效的 ID 在后续流程中引发级联故障。
    if (res.error || !res.data) {
      throw new Error(`Session not found: ${sessionId}`)
    }
    return sessionId
  }

  // [系统架构师]: 容错设计（Resilience）。使用指数退避或线性延迟的重试机制，应对瞬时的网络抖动或服务端冷启动延迟。
  for (let attempt = 1; attempt <= SESSION_CREATE_MAX_RETRIES; attempt++) {
    // [产品经理]: 新建会话的默认行为配置。这里硬编码了 `question` 权限为 `deny`，因为在 `run` 模式（非交互式 CLI）下，Agent 绝对不允许向终端用户抛出提问阻塞流程。
    const res = await client.session.create({
      body: {
        title: `${PUBLISHED_PACKAGE_NAME} run`,
        permission: [
          { permission: "question", action: "deny" as const, pattern: "*" },
        ],
      } as Record<string, unknown>,
      query: { directory },
    })

    // [全栈开发工程师]: 错误处理与降级。当请求失败时，不仅要记录错误，还要为用户提供清晰的重试反馈（使用 pc 格式化输出）。
    if (res.error) {
      console.error(
        pc.yellow(`Session create attempt ${attempt}/${SESSION_CREATE_MAX_RETRIES} failed:`)
      )
      console.error(pc.dim(`  Error: ${serializeError(res.error)}`))

      // [全栈开发工程师]: 线性退避重试（Linear Backoff）。如果未达到最大重试次数，则挂起当前 Promise，等待计算出的 delay 毫秒数。
      if (attempt < SESSION_CREATE_MAX_RETRIES) {
        const delay = SESSION_CREATE_RETRY_DELAY_MS * attempt
        console.log(pc.dim(`  Retrying in ${delay}ms...`))
        await new Promise((resolve) => setTimeout(resolve, delay))
      }
      continue
    }

    // [系统架构师]: 成功路径。一旦成功获取到服务端分配的会话 ID，立刻跳出循环返回。
    if (res.data?.id) {
      return res.data.id
    }

    // [AI开发专家]: 异常状态处理。处理 HTTP 请求成功（200 OK）但业务负载（Payload）不符合预期（缺失 ID）的边界情况。
    console.error(
      pc.yellow(
        `Session create attempt ${attempt}/${SESSION_CREATE_MAX_RETRIES}: No session ID returned`
      )
    )

    if (attempt < SESSION_CREATE_MAX_RETRIES) {
      const delay = SESSION_CREATE_RETRY_DELAY_MS * attempt
      console.log(pc.dim(`  Retrying in ${delay}ms...`))
      await new Promise((resolve) => setTimeout(resolve, delay))
    }
  }

  // [系统架构师]: 兜底异常抛出。如果耗尽了所有重试次数依然无法建立会话，必须明确向上层抛出致命异常，终止当前 CLI 运行。
  throw new Error("Failed to create session after all retries")
}
