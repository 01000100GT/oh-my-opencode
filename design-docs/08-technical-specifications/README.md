# 技术规格书 - Oh My OpenCode

## 概述

本文档提供了 Oh My OpenCode 优化项目的详细技术规格，包括数据结构、API 接口、配置选项等。

**文档目标受众**: 开发工程师、架构师、技术负责人

---

## 目录

1. [数据结构](#数据结构)
2. [API 接口](#api-接口)
3. [配置规格](#配置规格)
4. [错误处理](#错误处理)
5. [性能指标](#性能指标)
6. [安全要求](#安全要求)

---

## 数据结构

### 核心类型

#### APIRequest

```typescript
interface APIRequest {
  // 基本参数
  prompt: string;
  model: string;
  
  // 可选参数
  maxTokens?: number;
  temperature?: number;
  topP?: number;
  topK?: number;
  stopSequences?: string[];
  tools?: Tool[];
  
  // 流式选项
  stream?: boolean;
  
  // 上下文
  context?: RequestContext;
  
  // 元数据
  metadata?: RequestMetadata;
}

interface RequestContext {
  sessionId: string;
  userId?: string;
  projectId?: string;
  features?: FeatureFlags;
}

interface RequestMetadata {
  priority: 'critical' | 'normal' | 'background';
  timeout?: number;
  retryCount?: number;
  traceId?: string;
}
```

#### APIResponse

```typescript
interface APIResponse {
  // 响应内容
  content: string;
  finishReason: 'stop' | 'length' | 'content_filter';
  
  // 模型信息
  model: string;
  provider: string;
  
  // 性能指标
  tokensUsed: {
    prompt: number;
    completion: number;
    total: number;
  };
  
  // 延迟信息
  latency: {
    queue: number;
    processing: number;
    total: number;
  };
  
  // 缓存信息
  cached: boolean;
  cacheKey?: string;
  
  // 元数据
  metadata: ResponseMetadata;
}

interface ResponseMetadata {
  requestId: string;
  traceId: string;
  timestamp: number;
  duration: number;
  retryCount: number;
  fallbackUsed: boolean;
}
```

#### CachedResponse

```typescript
interface CachedResponse extends APIResponse {
  timestamp: number;
  ttl: number;
  hitCount: number;
  lastAccessed: number;
}
```

### 智能体类型

#### AgentConfig

```typescript
interface AgentConfig {
  // 基本信息
  name: string;
  description: string;
  version: string;
  
  // 模型配置
  model: string;
  temperature?: number;
  maxTokens?: number;
  
  // 工具配置
  tools?: {
    include?: string[];
    exclude?: string[];
  };
  
  // 权限配置
  permission?: {
    edit?: 'allow' | 'deny' | 'ask';
    bash?: 'allow' | 'deny' | 'ask';
    read?: 'allow' | 'deny';
  };
  
  // 思考配置
  thinking?: {
    budget?: number;
    enabled?: boolean;
  };
  
  // 元数据
  metadata: AgentMetadata;
}

interface AgentMetadata {
  author: string;
  tags: string[];
  capabilities: string[];
  limitations: string[];
}
```

#### Task

```typescript
interface Task {
  id: string;
  type: TaskType;
  description: string;
  context: Context;
  
  // 执行选项
  options?: TaskOptions;
  
  // 优先级
  priority: TaskPriority;
  
  // 依赖关系
  dependencies?: string[];
  
  // 超时
  timeout?: number;
  
  // 元数据
  metadata?: TaskMetadata;
}

type TaskType = 
  | 'research'
  | 'analysis'
  | 'implementation'
  | 'review'
  | 'documentation'
  | 'refactoring';

type TaskPriority = 'critical' | 'high' | 'medium' | 'low';

interface TaskOptions {
  // 智能体选择
  agent?: string;
  
  // 工具选择
  tools?: string[];
  
  // 模型选择
  model?: string;
  
  // 并发控制
  maxConcurrency?: number;
  
  // 重试配置
  retryPolicy?: RetryPolicy;
}

interface RetryPolicy {
  maxRetries: number;
  backoffMultiplier: number;
  initialDelay: number;
  maxDelay: number;
}

interface TaskMetadata {
  createdAt: number;
  createdBy?: string;
  estimatedDuration?: number;
  tags?: string[];
}
```

#### SubTask

```typescript
interface SubTask extends Task {
  parentId: string;
  order: number;
  requiredAgents: string[];
  requiredTools: string[];
}
```

### 监控类型

#### Metrics

```typescript
interface Metric {
  name: string;
  type: MetricType;
  value: number;
  timestamp: number;
  tags?: Record<string, string>;
}

type MetricType = 'counter' | 'gauge' | 'histogram' | 'summary';

interface Histogram {
  count: number;
  sum: number;
  buckets: Map<number, number>;
  
  percentile(p: number): number;
  avg(): number;
  min(): number;
  max(): number;
}
```

#### Span

```typescript
interface Span {
  id: string;
  traceId: string;
  parentId?: string;
  name: string;
  
  // 时间信息
  startTime: number;
  endTime?: number;
  duration?: number;
  
  // 标签和日志
  tags: Record<string, string>;
  logs: SpanLog[];
  
  // 状态
  status: SpanStatus;
}

interface SpanLog {
  timestamp: number;
  level: 'debug' | 'info' | 'warn' | 'error';
  message: string;
  fields?: Record<string, unknown>;
}

type SpanStatus = 'ok' | 'error' | 'cancelled';
```

---

## API 接口

### API Facade

```typescript
interface APIFacade {
  // 同步调用
  callAPI(request: APIRequest): Promise<APIResponse>;
  
  // 流式调用
  callAPIStream(request: APIRequest): AsyncGenerator<APIResponseChunk>;
  
  // 批量调用
  batchCallAPI(requests: APIRequest[]): Promise<APIResponse[]>;
  
  // 健康检查
  healthCheck(): Promise<HealthStatus>;
  
  // 获取统计信息
  getStats(): Promise<APIStats>;
}

interface APIResponseChunk {
  content: string;
  finishReason?: string;
  metadata: ResponseMetadata;
}

interface HealthStatus {
  status: 'healthy' | 'degraded' | 'unhealthy';
  providers: Record<string, ProviderHealth>;
  lastCheck: number;
}

interface ProviderHealth {
  status: 'up' | 'down' | 'degraded';
  latency: number;
  errorRate: number;
  lastError?: string;
}

interface APIStats {
  totalCalls: number;
  successfulCalls: number;
  failedCalls: number;
  averageLatency: number;
  cacheHitRate: number;
  cost: number;
}
```

### Cache Manager

```typescript
interface CacheManager {
  // 获取缓存
  get(request: APIRequest): Promise<CachedResponse | null>;
  
  // 设置缓存
  set(request: APIRequest, response: APIResponse): Promise<void>;
  
  // 删除缓存
  delete(key: string): Promise<void>;
  
  // 清空缓存
  clear(): Promise<void>;
  
  // 获取统计信息
  getStats(): Promise<CacheStats>;
}

interface CacheStats {
  hits: number;
  misses: number;
  hitRate: number;
  size: number;
  keys: number;
}
```

### Smart Router

```typescript
interface SmartRouter {
  // 选择客户端
  selectClient(request: APIRequest): Promise<APIClient>;
  
  // 更新统计
  updateStats(clientName: string, result: CallResult): void;
  
  // 获取客户端统计
  getClientStats(): Map<string, ClientStats>;
  
  // 配置路由策略
  configure(policy: RouterPolicy): void;
}

interface CallResult {
  success: boolean;
  latency: number;
  tokensUsed: number;
  cost: number;
}

interface ClientStats {
  totalCalls: number;
  successCount: number;
  failureCount: number;
  successRate: number;
  avgLatency: number;
  avgTokens: number;
  totalCost: number;
  lastUsed: number;
}

interface RouterPolicy {
  algorithm: 'ucb1' | 'epsilon-greedy' | 'thompson-sampling';
  explorationFactor: number;
  costWeight: number;
  latencyWeight: number;
  qualityWeight: number;
}
```

### Rate Limiter

```typescript
interface RateLimiter {
  // 获取令牌
  acquire(
    provider: string,
    priority?: Priority,
    amount?: number
  ): Promise<void>;
  
  // 尝试获取令牌（非阻塞）
  tryAcquire(
    provider: string,
    priority?: Priority,
    amount?: number
  ): boolean;
  
  // 获取等待时间
  getWaitTime(provider: string, amount: number): number;
  
  // 获取统计
  getStats(provider: string): RateLimiterStats;
}

type Priority = 'critical' | 'normal' | 'background';

interface RateLimiterStats {
  availableTokens: number;
  capacity: number;
  refillRate: number;
  queueSize: number;
}
```

### Circuit Breaker

```typescript
interface CircuitBreaker {
  // 执行操作
  execute<T>(operation: () => Promise<T>): Promise<T>;
  
  // 获取状态
  getState(): CircuitBreakerState;
  
  // 重置断路器
  reset(): void;
  
  // 获取统计
  getStats(): CircuitBreakerStats;
}

type CircuitBreakerState = 'closed' | 'open' | 'half-open';

interface CircuitBreakerStats {
  state: CircuitBreakerState;
  failureCount: number;
  successCount: number;
  lastFailureTime?: number;
  lastSuccessTime?: number;
  nextRetryTime?: number;
}
```

### Orchestrator

```typescript
interface Orchestrator {
  // 编排任务
  orchestrate(task: Task): Promise<ExecutionResult>;
  
  // 取消任务
  cancel(taskId: string): Promise<void>;
  
  // 获取任务状态
  getStatus(taskId: string): Promise<TaskStatus>;
  
  // 获取所有任务
  getTasks(): Promise<Task[]>;
  
  // 暂停编排
  pause(): void;
  
  // 恢复编排
  resume(): void;
}

interface ExecutionResult {
  taskId: string;
  status: 'completed' | 'failed' | 'cancelled';
  subTasks: SubTaskResult[];
  totalTime: number;
  totalCost: number;
  output: string;
  error?: Error;
}

interface SubTaskResult {
  subTaskId: string;
  status: 'completed' | 'failed' | 'skipped';
  agent: string;
  output: string;
  duration: number;
  cost: number;
  error?: Error;
}

type TaskStatus = 
  | 'pending'
  | 'running'
  | 'paused'
  | 'completed'
  | 'failed'
  | 'cancelled';
```

---

## 配置规格

### 主配置

```typescript
interface OMOConfig {
  // API 配置
  api: APIConfig;
  
  // 缓存配置
  cache: CacheConfig;
  
  // 路由配置
  router: RouterConfig;
  
  // 限流配置
  rateLimiter: RateLimiterConfig;
  
  // 断路器配置
  circuitBreaker: CircuitBreakerConfig;
  
  // 连接池配置
  connectionPool: ConnectionPoolConfig;
  
  // 监控配置
  monitoring: MonitoringConfig;
  
  // 智能体配置
  agents: AgentsConfig;
  
  // 工具配置
  tools: ToolsConfig;
  
  // Hook 配置
  hooks: HooksConfig;
}

// API 配置
interface APIConfig {
  providers: Record<string, ProviderConfig>;
  defaultProvider: string;
  timeout: number;
  maxRetries: number;
}

interface ProviderConfig {
  baseURL: string;
  apiKey?: string; // 从 Keychain 读取
  models: string[];
  timeout?: number;
}

// 缓存配置
interface CacheConfig {
  l1: {
    enabled: boolean;
    maxSize: number; // bytes
    ttl: number; // seconds
  };
  l2: {
    enabled: boolean;
    dir: string;
    maxSize: number; // bytes
    ttl: number; // seconds
  };
}

// 路由配置
interface RouterConfig {
  algorithm: RouterAlgorithm;
  explorationFactor: number;
  costWeight: number;
  latencyWeight: number;
  qualityWeight: number;
  minConfidence: number;
}

type RouterAlgorithm = 'ucb1' | 'epsilon-greedy' | 'thompson-sampling';

// 限流配置
interface RateLimiterConfig {
  enabled: boolean;
  providers: Record<string, ProviderRateLimit>;
}

interface ProviderRateLimit {
  capacity: number;
  refillRate: number;
  refillInterval: number; // ms
}

// 断路器配置
interface CircuitBreakerConfig {
  enabled: boolean;
  providers: Record<string, ProviderCircuitBreaker>;
}

interface ProviderCircuitBreaker {
  failureThreshold: number;
  resetTimeout: number; // ms
  halfOpenMaxCalls: number;
}

// 连接池配置
interface ConnectionPoolConfig {
  maxConnections: number;
  minConnections: number;
  idleTimeout: number; // ms
  acquireTimeout: number; // ms
  healthCheckInterval: number; // ms
}

// 监控配置
interface MonitoringConfig {
  enabled: boolean;
  metrics: {
    enabled: boolean;
    endpoint?: string;
    interval: number; // ms
  };
  tracing: {
    enabled: boolean;
    endpoint?: string;
    samplingRate: number;
  };
  logging: {
    level: LogLevel;
    maxFiles: number;
    maxSize: number; // bytes
  };
}

type LogLevel = 'debug' | 'info' | 'warn' | 'error';

// 智能体配置
interface AgentsConfig {
  enabled: string[];
  disabled: string[];
  default: string;
  custom: Record<string, AgentConfig>;
}

// 工具配置
interface ToolsConfig {
  enabled: string[];
  disabled: string[];
  custom: Record<string, ToolConfig>;
}

interface ToolConfig {
  name: string;
  description: string;
  handler: string;
  options?: Record<string, unknown>;
}

// Hook 配置
interface HooksConfig {
  enabled: string[];
  disabled: string[];
  custom: Record<string, HookConfig>;
}

interface HookConfig {
  name: string;
  events: string[];
  handler: string;
  options?: Record<string, unknown>;
}
```

### 默认配置

```typescript
export const DEFAULT_CONFIG: OMOConfig = {
  api: {
    providers: {
      anthropic: {
        baseURL: 'https://api.anthropic.com',
        models: [
          'claude-opus-4-5',
          'claude-sonnet-4-5',
          'claude-haiku-4-5'
        ],
        timeout: 30000
      },
      openai: {
        baseURL: 'https://api.openai.com/v1',
        models: [
          'gpt-5.2',
          'gpt-4-turbo',
          'gpt-3.5-turbo'
        ],
        timeout: 30000
      },
      google: {
        baseURL: 'https://generativelanguage.googleapis.com/v1',
        models: [
          'gemini-3-pro-preview',
          'gemini-3-flash'
        ],
        timeout: 30000
      }
    },
    defaultProvider: 'anthropic',
    timeout: 30000,
    maxRetries: 3
  },
  
  cache: {
    l1: {
      enabled: true,
      maxSize: 2147483648, // 2GB
      ttl: 3600 // 1 hour
    },
    l2: {
      enabled: true,
      dir: '~/.cache/oh-my-opencode',
      maxSize: 10737418240, // 10GB
      ttl: 86400 // 24 hours
    }
  },
  
  router: {
    algorithm: 'ucb1',
    explorationFactor: 2.0,
    costWeight: 0.3,
    latencyWeight: 0.4,
    qualityWeight: 0.3,
    minConfidence: 0.8
  },
  
  rateLimiter: {
    enabled: true,
    providers: {
      anthropic: {
        capacity: 50,
        refillRate: 10,
        refillInterval: 60000 // 1 minute
      },
      openai: {
        capacity: 100,
        refillRate: 20,
        refillInterval: 60000
      },
      google: {
        capacity: 60,
        refillRate: 15,
        refillInterval: 60000
      }
    }
  },
  
  circuitBreaker: {
    enabled: true,
    providers: {
      anthropic: {
        failureThreshold: 5,
        resetTimeout: 60000,
        halfOpenMaxCalls: 3
      },
      openai: {
        failureThreshold: 5,
        resetTimeout: 60000,
        halfOpenMaxCalls: 3
      },
      google: {
        failureThreshold: 5,
        resetTimeout: 60000,
        halfOpenMaxCalls: 3
      }
    }
  },
  
  connectionPool: {
    maxConnections: 10,
    minConnections: 2,
    idleTimeout: 300000, // 5 minutes
    acquireTimeout: 5000,
    healthCheckInterval: 30000 // 30 seconds
  },
  
  monitoring: {
    enabled: true,
    metrics: {
      enabled: true,
      interval: 60000 // 1 minute
    },
    tracing: {
      enabled: true,
      samplingRate: 0.1
    },
    logging: {
      level: 'info',
      maxFiles: 5,
      maxSize: 104857600 // 100MB
    }
  },
  
  agents: {
    enabled: ['sisyphus', 'oracle', 'librarian', 'explore'],
    disabled: [],
    default: 'sisyphus',
    custom: {}
  },
  
  tools: {
    enabled: ['read', 'write', 'grep', 'glob'],
    disabled: [],
    custom: {}
  },
  
  hooks: {
    enabled: ['keyword-detector', 'todo-continuation-enforcer'],
    disabled: [],
    custom: {}
  }
};
```

---

## 错误处理

### 错误分类

```typescript
export class OMOError extends Error {
  constructor(
    message: string,
    public code: ErrorCode,
    public recoverable: boolean = true,
    public context?: Record<string, unknown>
  ) {
    super(message);
    this.name = 'OMOError';
    Error.captureStackTrace(this, OMOError);
  }
}

export enum ErrorCode {
  // API 错误 (API_*)
  API_TIMEOUT = 'API_TIMEOUT',
  API_RATE_LIMIT = 'API_RATE_LIMIT',
  API_QUOTA_EXCEEDED = 'API_QUOTA_EXCEEDED',
  API_INVALID_KEY = 'API_INVALID_KEY',
  API_INVALID_REQUEST = 'API_INVALID_REQUEST',
  API_SERVICE_UNAVAILABLE = 'API_SERVICE_UNAVAILABLE',
  API_NETWORK_ERROR = 'API_NETWORK_ERROR',
  
  // 缓存错误 (CACHE_*)
  CACHE_MISS = 'CACHE_MISS',
  CACHE_CORRUPTED = 'CACHE_CORRUPTED',
  CACHE_FULL = 'CACHE_FULL',
  CACHE_ERROR = 'CACHE_ERROR',
  
  // 限流错误 (RATE_*)
  RATE_LIMIT_EXCEEDED = 'RATE_LIMIT_EXCEEDED',
  RATE_LIMIT_CONFIG_ERROR = 'RATE_LIMIT_CONFIG_ERROR',
  
  // 断路器错误 (CB_*)
  CB_OPEN = 'CB_OPEN',
  CB_HALF_OPEN = 'CB_HALF_OPEN',
  CB_CONFIG_ERROR = 'CB_CONFIG_ERROR',
  
  // 连接池错误 (POOL_*)
  POOL_EXHAUSTED = 'POOL_EXHAUSTED',
  POOL_TIMEOUT = 'POOL_TIMEOUT',
  POOL_CLOSED = 'POOL_CLOSED',
  
  // Orchestrator 错误 (ORCH_*)
  ORCH_DECOMPOSITION_FAILED = 'ORCH_DECOMPOSITION_FAILED',
  ORCH_EXECUTION_FAILED = 'ORCH_EXECUTION_FAILED',
  ORCH_TIMEOUT = 'ORCH_TIMEOUT',
  ORCH_CANCELLED = 'ORCH_CANCELLED',
  ORCH_INVALID_TASK = 'ORCH_INVALID_TASK',
  
  // 智能体错误 (AGENT_*)
  AGENT_NOT_FOUND = 'AGENT_NOT_FOUND',
  AGENT_EXECUTION_FAILED = 'AGENT_EXECUTION_FAILED',
  AGENT_TIMEOUT = 'AGENT_TIMEOUT',
  AGENT_INVALID_CONFIG = 'AGENT_INVALID_CONFIG',
  
  // 工具错误 (TOOL_*)
  TOOL_NOT_FOUND = 'TOOL_NOT_FOUND',
  TOOL_EXECUTION_FAILED = 'TOOL_EXECUTION_FAILED',
  TOOL_TIMEOUT = 'TOOL_TIMEOUT',
  TOOL_INVALID_INPUT = 'TOOL_INVALID_INPUT',
  
  // 配置错误 (CONFIG_*)
  CONFIG_INVALID = 'CONFIG_INVALID',
  CONFIG_MISSING = 'CONFIG_MISSING',
  CONFIG_PARSE_ERROR = 'CONFIG_PARSE_ERROR',
  
  // 系统错误 (SYS_*)
  SYS_OUT_OF_MEMORY = 'SYS_OUT_OF_MEMORY',
  SYS_DISK_FULL = 'SYS_DISK_FULL',
  SYS_WORKER_CRASHED = 'SYS_WORKER_CRASHED',
  SYS_IPC_ERROR = 'SYS_IPC_ERROR',
  SYS_UNKNOWN = 'SYS_UNKNOWN'
}
```

### 错误处理策略

```typescript
export class ErrorHandler {
  private strategies: Map<ErrorCode, ErrorStrategy> = new Map();
  
  constructor() {
    this.registerDefaultStrategies();
  }
  
  async handle(error: OMOError): Promise<ErrorResult> {
    const strategy = this.strategies.get(error.code);
    
    if (!strategy || !error.recoverable) {
      return {
        success: false,
        action: 'abort',
        message: error.message
      };
    }
    
    return await strategy.handle(error);
  }
  
  registerStrategy(code: ErrorCode, strategy: ErrorStrategy): void {
    this.strategies.set(code, strategy);
  }
  
  private registerDefaultStrategies(): void {
    // API 超时 - 重试
    this.registerStrategy(ErrorCode.API_TIMEOUT, {
      async handle(error) {
        await sleep(2000); // 等待 2 秒
        return { success: true, action: 'retry', message: 'Retrying...' };
      }
    });
    
    // API 限流 - 等待并重试
    this.registerStrategy(ErrorCode.API_RATE_LIMIT, {
      async handle(error) {
        const waitTime = error.context?.retryAfter || 60000;
        await sleep(waitTime);
        return { success: true, action: 'retry', message: `Retrying after ${waitTime}ms` };
      }
    });
    
    // 缓存未命中 - 继续执行
    this.registerStrategy(ErrorCode.CACHE_MISS, {
      async handle(error) {
        return { success: true, action: 'continue', message: 'Cache miss, fetching from API' };
      }
    });
    
    // 断路器打开 - 使用降级
    this.registerStrategy(ErrorCode.CB_OPEN, {
      async handle(error) {
        return { success: true, action: 'fallback', message: 'Using fallback API' };
      }
    });
    
    // 连接池耗尽 - 等待
    this.registerStrategy(ErrorCode.POOL_EXHAUSTED, {
      async handle(error) {
        await sleep(1000);
        return { success: true, action: 'retry', message: 'Waiting for available connection' };
      }
    });
  }
}

interface ErrorStrategy {
  handle(error: OMOError): Promise<ErrorResult>;
}

interface ErrorResult {
  success: boolean;
  action: 'retry' | 'continue' | 'fallback' | 'abort';
  message: string;
}
```

---

## 性能指标

### 关键指标定义

```typescript
export const KEY_METRICS = {
  // API 指标
  'api.calls.total': {
    type: 'counter',
    description: 'Total number of API calls',
    unit: 'calls'
  },
  'api.calls.successful': {
    type: 'counter',
    description: 'Number of successful API calls',
    unit: 'calls'
  },
  'api.calls.failed': {
    type: 'counter',
    description: 'Number of failed API calls',
    unit: 'calls'
  },
  'api.latency': {
    type: 'histogram',
    description: 'API call latency',
    unit: 'ms',
    buckets: [10, 50, 100, 500, 1000, 2000, 5000, 10000]
  },
  'api.tokens.used': {
    type: 'counter',
    description: 'Total tokens used',
    unit: 'tokens'
  },
  'api.cost': {
    type: 'counter',
    description: 'Total API cost',
    unit: 'USD'
  },
  
  // 缓存指标
  'cache.hits': {
    type: 'counter',
    description: 'Number of cache hits',
    unit: 'hits'
  },
  'cache.misses': {
    type: 'counter',
    description: 'Number of cache misses',
    unit: 'misses'
  },
  'cache.size': {
    type: 'gauge',
    description: 'Cache size',
    unit: 'bytes'
  },
  'cache.keys': {
    type: 'gauge',
    description: 'Number of cache keys',
    unit: 'keys'
  },
  
  // 系统指标
  'system.memory.used': {
    type: 'gauge',
    description: 'Memory usage',
    unit: 'bytes'
  },
  'system.memory.available': {
    type: 'gauge',
    description: 'Available memory',
    unit: 'bytes'
  },
  'system.cpu.usage': {
    type: 'gauge',
    description: 'CPU usage',
    unit: 'percent'
  },
  'system.disk.usage': {
    type: 'gauge',
    description: 'Disk usage',
    unit: 'percent'
  },
  
  // 连接池指标
  'pool.connections.active': {
    type: 'gauge',
    description: 'Number of active connections',
    unit: 'connections'
  },
  'pool.connections.idle': {
    type: 'gauge',
    description: 'Number of idle connections',
    unit: 'connections'
  },
  'pool.connections.waiting': {
    type: 'gauge',
    description: 'Number of waiting requests',
    unit: 'requests'
  },
  
  // 限流指标
  'ratelimit.tokens.available': {
    type: 'gauge',
    description: 'Available tokens',
    unit: 'tokens'
  },
  'ratelimit.requests.waiting': {
    type: 'gauge',
    description: 'Number of waiting requests',
    unit: 'requests'
  },
  
  // 断路器指标
  'circuitbreaker.state': {
    type: 'gauge',
    description: 'Circuit breaker state (0=closed, 1=open, 2=half-open)',
    unit: 'state'
  },
  'circuitbreaker.failures': {
    type: 'counter',
    description: 'Number of circuit breaker failures',
    unit: 'failures'
  },
  
  // Orchestrator 指标
  'orchestrator.tasks.total': {
    type: 'counter',
    description: 'Total number of tasks',
    unit: 'tasks'
  },
  'orchestrator.tasks.completed': {
    type: 'counter',
    description: 'Number of completed tasks',
    unit: 'tasks'
  },
  'orchestrator.tasks.failed': {
    type: 'counter',
    description: 'Number of failed tasks',
    unit: 'tasks'
  },
  'orchestrator.duration': {
    type: 'histogram',
    description: 'Task execution duration',
    unit: 'ms',
    buckets: [1000, 5000, 10000, 30000, 60000, 120000, 300000]
  }
};
```

### 性能目标

```typescript
export const PERFORMANCE_TARGETS = {
  // 响应时间
  latency: {
    p50: 1500, // 1.5s
    p95: 2000, // 2s
    p99: 5000  // 5s
  },
  
  // 成功率
  successRate: {
    api: 0.999, // 99.9%
    task: 0.95,  // 95%
    subtask: 0.98 // 98%
  },
  
  // 资源使用
  resources: {
    memory: {
      idle: 4294967296,   // 4GB
      peak: 8589934592    // 8GB
    },
    cpu: {
      idle: 0.1,  // 10%
      peak: 0.8  // 80%
    }
  },
  
  // 缓存
  cache: {
    hitRate: 0.6,  // 60%
    maxSize: 10737418240 // 10GB
  },
  
  // 连接池
  pool: {
    utilization: 0.8, // 80%
    idleTimeout: 300000, // 5 minutes
    maxWaitTime: 5000 // 5 seconds
  }
};
```

---

## 安全要求

### 密钥管理

```typescript
export interface KeychainConfig {
  provider: 'darwin' | 'windows' | 'linux' | 'secret-service';
  serviceName: string;
  accountName: string;
}

export interface KeyStorage {
  set(key: string, value: string): Promise<void>;
  get(key: string): Promise<string | null>;
  delete(key: string): Promise<void>;
  exists(key: string): Promise<boolean>;
  list(): Promise<string[]>;
}

// 密钥加密
export interface KeyEncryption {
  encrypt(value: string): Promise<string>;
  decrypt(encrypted: string): Promise<string>;
}
```

### 数据保护

```typescript
export interface DataProtection {
  // 敏感数据过滤
  filterSensitive(data: string): string;
  
  // 数据脱敏
  anonymize(data: string): string;
  
  // 数据加密
  encrypt(data: string): Promise<string>;
  
  // 数据解密
  decrypt(encrypted: string): Promise<string>;
}

export const SENSITIVE_PATTERNS = [
  /password\s*[:=]\s*["']?([^"'\s]+)["']?/gi,
  /api[_-]?key\s*[:=]\s*["']?([^"'\s]+)["']?/gi,
  /token\s*[:=]\s*["']?([^"'\s]+)["']?/gi,
  /secret\s*[:=]\s*["']?([^"'\s]+)["']?/gi
];
```

### 审计日志

```typescript
export interface AuditLog {
  timestamp: number;
  level: AuditLevel;
  event: string;
  userId?: string;
  sessionId?: string;
  details: Record<string, unknown>;
}

export type AuditLevel = 'info' | 'warn' | 'error' | 'critical';

export const AUDIT_EVENTS = {
  API_KEY_ACCESS: 'api_key_access',
  API_KEY_CREATED: 'api_key_created',
  API_KEY_DELETED: 'api_key_deleted',
  API_CALL_INITIATED: 'api_call_initiated',
  API_CALL_COMPLETED: 'api_call_completed',
  API_CALL_FAILED: 'api_call_failed',
  CACHE_HIT: 'cache_hit',
  CACHE_MISS: 'cache_miss',
  CONFIG_CHANGED: 'config_changed',
  AGENT_EXECUTED: 'agent_executed',
  TOOL_EXECUTED: 'tool_executed',
  ERROR_OCCURRED: 'error_occurred'
};
```

---

## 总结

本技术规格书提供了 Oh My OpenCode 优化项目的详细技术定义，包括：

1. ✅ **完整的数据结构** - 所有核心接口和类型
2. ✅ **详细的 API 规格** - 所有公共接口
3. ✅ **全面的配置选项** - 可配置的所有参数
4. ✅ **健壮的错误处理** - 错误分类和处理策略
5. ✅ **明确的性能指标** - 关键指标和目标
6. ✅ **严格的安全要求** - 密钥管理和数据保护

**下一步**: 阅读 [测试策略](../09-testing-strategy/README.md)

---

**文档版本**: v1.0  
**最后更新**: 2026-01-19  
**技术负责人**: 架构团队  
**审核状态**: 已审核
