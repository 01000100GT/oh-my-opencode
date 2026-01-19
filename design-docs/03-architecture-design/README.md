# 架构优化设计 - Oh My OpenCode

## 设计概述

本文档详细说明了 Oh My OpenCode 插件的架构优化方案，基于单机插件环境和网络 API 调用的特殊需求。

**设计原则**:
1. **轻量化** - 插件启动 < 500ms，空闲内存 < 4GB
2. **模块化** - 高内聚低耦合，易于测试和维护
3. **可观测** - 完整的监控和追踪能力
4. **可扩展** - 支持新功能和新 API 提供商
5. **隔离性** - 插件崩溃不影响 OpenCode 主程序

---

## 当前架构分析

### 架构现状

```
┌─────────────────────────────────────────────────────────┐
│                  OpenCode 主进程                      │
├─────────────────────────────────────────────────────────┤
│  ┌───────────────────────────────────────────────┐  │
│  │         oh-my-opencode 插件               │  │
│  │  ┌───────────────────────────────────────┐  │  │
│  │  │  Sisyphus Orchestrator (1531 lines) │  │  │
│  │  │  - Task Decomposition               │  │  │
│  │  │  - Agent Delegation                 │  │  │
│  │  │  - State Management                │  │  │
│  │  │  - Error Handling                 │  │  │
│  │  └───────────────────────────────────────┘  │  │
│  │                                           │  │
│  │  ┌───────────────────────────────────────┐  │  │
│  │  │  Agent System (10 agents)           │  │  │
│  │  └───────────────────────────────────────┘  │  │
│  │                                           │  │
│  │  ┌───────────────────────────────────────┐  │  │
│  │  │  Tools (20+ tools)                │  │  │
│  │  └───────────────────────────────────────┘  │  │
│  │                                           │  │
│  │  ┌───────────────────────────────────────┐  │  │
│  │  │  Hooks (31 hooks)                  │  │  │
│  │  └───────────────────────────────────────┘  │  │
│  │                                           │  │
│  │  ┌───────────────────────────────────────┐  │  │
│  │  │  API Clients (Direct)               │  │  │
│  └───────────────────────────────────────────────┘  │
│                                                 │
│  ┌───────────────────────────────────────────────┐  │
│  │         LSP / Tools / File System          │  │
│  └───────────────────────────────────────────────┘  │
└─────────────────────────────────────────────────────┘
                     │
                     ▼
        ┌─────────────────────────────┐
        │  Cloud LLM APIs         │
        │  • Anthropic            │
        │  • OpenAI               │
        │  • Google               │
        │  • ...                  │
        └─────────────────────────────┘
```

### 架构问题

1. **单体化严重** - orchestrator-sisyphus.ts 1531 行，职责不清晰
2. **缺乏隔离** - 插件崩溃可能影响 OpenCode
3. **API 调用分散** - 各组件直接调用，无统一管理
4. **状态管理混乱** - 无集中式状态管理器
5. **监控缺失** - 无性能指标和错误追踪

---

## 目标架构设计

### 整体架构

```
┌─────────────────────────────────────────────────────────┐
│                  OpenCode 主进程                      │
├─────────────────────────────────────────────────────────┤
│  ┌───────────────────────────────────────────────┐  │
│  │         Plugin Main Process                │  │
│  │  • Plugin Registration                     │  │
│  │  • Configuration Manager                  │  │
│  │  • IPC Bridge                          │  │
│  └───────────────────────────────────────────────┘  │
│                      │ IPC (Message Passing)        │
│                      ▼                           │
│  ┌───────────────────────────────────────────────┐  │
│  │         Worker Process 1                   │  │
│  │  ┌─────────────────────────────────────┐  │  │
│  │  │  API Layer                      │  │  │
│  │  │  • Unified API Client            │  │  │
│  │  │  • Smart Router                  │  │  │
│  │  │  • Retry Circuit Breaker        │  │  │
│  │  │  • Cache Manager                │  │  │
│  │  └─────────────────────────────────────┘  │  │
│  │  ┌─────────────────────────────────────┐  │  │
│  │  │  Orchestrator Layer             │  │  │
│  │  │  • Task Decomposer              │  │  │
│  │  │  • Agent Coordinator            │  │  │
│  │  │  • State Manager               │  │  │
│  │  │  • Result Aggregator           │  │  │
│  │  └─────────────────────────────────────┘  │  │
│  │  ┌─────────────────────────────────────┐  │  │
│  │  │  Agent System                  │  │  │
│  │  │  • Agent Registry              │  │  │
│  │  │  • Agent Factory               │  │  │
│  │  │  • Agent Pool                  │  │  │
│  │  └─────────────────────────────────────┘  │  │
│  │  ┌─────────────────────────────────────┐  │  │
│  │  │  Tools Layer                   │  │  │
│  │  │  • Tool Registry                │  │  │
│  │  │  • Tool Executor               │  │  │
│  │  └─────────────────────────────────────┘  │  │
│  └───────────────────────────────────────────────┘  │
│                      │ IPC                         │
│                      ▼                           │
│  ┌───────────────────────────────────────────────┐  │
│  │         Worker Process 2 (Background)      │  │
│  │  • Heavy Computations                      │  │
│  │  • LSP Clients                            │  │
│  │  • AST Operations                         │  │
│  └───────────────────────────────────────────────┘  │
│                      │                           │
│                      ▼                           │
│  ┌───────────────────────────────────────────────┐  │
│  │         Monitoring & Telemetry            │  │
│  │  • Metrics Collector                      │  │
│  │  • Error Tracer                          │  │
│  │  • Performance Profiler                  │  │
│  └───────────────────────────────────────────────┘  │
└─────────────────────────────────────────────────────┘
                     │
                     ▼
        ┌─────────────────────────────┐
        │  Cloud LLM APIs         │
        └─────────────────────────────┘
```

### 关键设计决策

#### 1. 多进程架构

**决策**: 使用主进程 + Worker 进程架构

**理由**:
- 插件崩溃不影响 OpenCode
- CPU 密集任务（LSP, AST）独立进程
- 更好的资源隔离和控制

**实现**:
```typescript
// src/core/process-manager.ts
export class ProcessManager {
  private mainProcess: ChildProcess;
  private workerProcesses: Map<string, ChildProcess> = new Map();
  
  async spawnWorker(name: string, module: string): Promise<ChildProcess> {
    const worker = fork(module, [], {
      silent: true,
      env: process.env
    });
    
    this.workerProcesses.set(name, worker);
    
    // IPC 通信桥接
    this.setupIPC(worker);
    
    return worker;
  }
  
  private setupIPC(worker: ChildProcess) {
    worker.on('message', (msg) => {
      // 处理来自 Worker 的消息
      this.handleWorkerMessage(msg);
    });
    
    worker.on('exit', (code) => {
      // 自动重启 Worker
      this.restartWorker(worker);
    });
  }
}
```

#### 2. 统一 API 层

**决策**: 所有 API 调用通过统一 API 层

**理由**:
- 统一错误处理和重试
- 集中缓存管理
- 一致的监控和追踪

**架构**:
```
┌─────────────────────────────────────────┐
│     Application Layer             │
│  (Agents, Tools, Hooks)           │
└────────────┬────────────────────────┘
             │
             ▼
┌─────────────────────────────────────────┐
│     API Facade                 │
│  • Unified Interface               │
│  • Request Validation              │
│  • Response Transformation         │
└────────────┬────────────────────────┘
             │
             ▼
┌─────────────────────────────────────────┐
│     Smart Router                │
│  • Model Selection                │
│  • Load Balancing                │
│  • Fallback Strategy             │
└────────────┬────────────────────────┘
             │
             ▼
┌─────────────────────────────────────────┐
│     API Client Manager          │
│  • Connection Pool               │
│  • Rate Limiter                 │
│  • Circuit Breaker               │
└────────────┬────────────────────────┘
             │
             ▼
┌─────────────────────────────────────────┐
│     External APIs              │
│  • Anthropic, OpenAI, etc.       │
└─────────────────────────────────────────┘
```

**实现**:
```typescript
// src/api/api-facade.ts
export class APIFacade {
  private router: SmartRouter;
  private cacheManager: CacheManager;
  private circuitBreaker: CircuitBreaker;
  
  async callAPI(request: APIRequest): Promise<APIResponse> {
    // 1. 检查缓存
    const cached = await this.cacheManager.get(request);
    if (cached) return cached;
    
    // 2. 断路器检查
    if (this.circuitBreaker.isOpen()) {
      throw new APIError('Service unavailable');
    }
    
    try {
      // 3. 路由到最优 API
      const client = await this.router.selectClient(request);
      
      // 4. 执行请求
      const response = await client.execute(request);
      
      // 5. 缓存结果
      await this.cacheManager.set(request, response);
      
      return response;
    } catch (error) {
      // 6. 错误处理和降级
      this.circuitBreaker.recordFailure();
      throw error;
    }
  }
}
```

#### 3. 模块化 Orchestrator

**决策**: 拆分 orchestrator-sisyphus.ts 为独立模块

**理由**:
- 单一职责原则
- 易于测试和维护
- 支持独立升级

**模块划分**:
```
orchestrator/
├── index.ts                    # 入口，组装各模块
├── task-decomposer.ts          # 任务分解
├── agent-coordinator.ts        # 智能体协调
├── state-manager.ts           # 状态管理
├── result-aggregator.ts       # 结果聚合
├── error-handler.ts           # 错误处理
└── types.ts                 # 类型定义
```

**任务分解模块**:
```typescript
// src/orchestrator/task-decomposer.ts
export class TaskDecomposer {
  private decomposer: ITaskDecomposer;
  
  constructor(config: DecomposerConfig) {
    this.decomposer = this.buildDecomposer(config);
  }
  
  async decompose(task: Task): Promise<SubTask[]> {
    // 使用 LLM 分析任务
    const analysis = await this.analyzeTask(task);
    
    // 生成子任务
    const subtasks = this.generateSubTasks(analysis);
    
    // 优化子任务顺序
    return this.optimizeOrder(subtasks);
  }
  
  private async analyzeTask(task: Task): Promise<TaskAnalysis> {
    // 调用快速模型分析任务
    const response = await this.decomposer.analyze(task);
    return response;
  }
}
```

#### 4. 状态管理

**决策**: 集中式状态管理

**理由**:
- 统一状态访问
- 支持持久化
- 便于调试和恢复

**实现**:
```typescript
// src/state/state-manager.ts
export class StateManager {
  private state: ApplicationState;
  private persistor: StatePersistor;
  
  async getState(): Promise<ApplicationState> {
    return this.state;
  }
  
  async updateState(updater: (state: ApplicationState) => ApplicationState): Promise<void> {
    this.state = updater(this.state);
    await this.persistor.save(this.state);
  }
  
  async persist(): Promise<void> {
    await this.persistor.save(this.state);
  }
  
  async restore(): Promise<void> {
    this.state = await this.persistor.load();
  }
}
```

---

## 关键组件设计

### 1. API 层

#### Smart Router

**职责**: 智能选择最优 API 客户端

**算法**: 多臂老虎机（MAB）+ 成本优化

```typescript
// src/api/smart-router.ts
export class SmartRouter {
  private clients: Map<string, APIClient> = new Map();
  private stats: Map<string, ClientStats> = new Map();
  
  async selectClient(request: APIRequest): Promise<APIClient> {
    const candidates = this.getEligibleClients(request);
    
    if (candidates.length === 1) {
      return candidates[0];
    }
    
    // 使用 UCB1 算法选择客户端
    let bestClient: APIClient | null = null;
    let bestScore = -Infinity;
    
    for (const client of candidates) {
      const stats = this.stats.get(client.name);
      const score = this.ucb1Score(stats);
      
      if (score > bestScore) {
        bestScore = score;
        bestClient = client;
      }
    }
    
    return bestClient;
  }
  
  private ucb1Score(stats: ClientStats): number {
    const avgReward = stats.successRate;
    const exploration = Math.sqrt(2 * Math.log(stats.totalCalls) / stats.totalCalls);
    return avgReward + exploration;
  }
}
```

#### Cache Manager

**职责**: 多级缓存管理

**架构**:
```
┌─────────────────────────────────────┐
│     L1: In-Memory Cache        │
│  • Fast access                  │
│  • Limited size (2GB)            │
│  • LRU eviction                 │
└────────────┬────────────────────┘
             │ Miss
             ▼
┌─────────────────────────────────────┐
│     L2: Local File Cache        │
│  • Persistent                   │
│  • Larger size (10GB)            │
│  • Indexed by hash              │
└────────────┬────────────────────┘
             │ Miss
             ▼
┌─────────────────────────────────────┐
│     L3: API Request           │
└─────────────────────────────────────┘
```

**实现**:
```typescript
// src/api/cache-manager.ts
export class CacheManager {
  private l1Cache: LRUCache<string, CachedResponse>;
  private l2Cache: LocalFileCache;
  
  async get(key: string): Promise<CachedResponse | null> {
    // 尝试 L1 缓存
    let cached = this.l1Cache.get(key);
    if (cached && !this.isExpired(cached)) {
      return cached;
    }
    
    // 尝试 L2 缓存
    cached = await this.l2Cache.get(key);
    if (cached && !this.isExpired(cached)) {
      // 提升 L2 到 L1
      this.l1Cache.set(key, cached);
      return cached;
    }
    
    return null;
  }
  
  async set(key: string, response: CachedResponse): Promise<void> {
    // 设置 L1 缓存
    this.l1Cache.set(key, response);
    
    // 异步设置 L2 缓存
    this.l2Cache.set(key, response).catch(console.error);
  }
}
```

#### Circuit Breaker

**职责**: 防止级联失败

**状态机**:
```
┌──────────┐     失败阈值     ┌──────────┐
│  Closed  │ ───────────────► │  Open    │
└──────────┘                  └──────────┘
     ▲                             │
     │ 半开状态超时                  │
     │                             │ 成功
└─────────────────────────────────────┘
     半开状态
  (Half-Open)
```

**实现**:
```typescript
// src/api/circuit-breaker.ts
export class CircuitBreaker {
  private state: 'closed' | 'open' | 'half-open' = 'closed';
  private failureCount = 0;
  private lastFailureTime = 0;
  
  async execute<T>(operation: () => Promise<T>): Promise<T> {
    if (this.state === 'open') {
      if (this.shouldAttemptReset()) {
        this.state = 'half-open';
      } else {
        throw new CircuitBreakerOpenError();
      }
    }
    
    try {
      const result = await operation();
      this.onSuccess();
      return result;
    } catch (error) {
      this.onFailure();
      throw error;
    }
  }
  
  private onFailure(): void {
    this.failureCount++;
    this.lastFailureTime = Date.now();
    
    if (this.failureCount >= this.failureThreshold) {
      this.state = 'open';
    }
  }
  
  private onSuccess(): void {
    if (this.state === 'half-open') {
      this.state = 'closed';
    }
    this.failureCount = 0;
  }
}
```

### 2. Orchestrator 层

#### Task Decomposer

**职责**: 将复杂任务分解为可执行的子任务

**算法**: LLM 辅助的任务分解

```typescript
// src/orchestrator/task-decomposer.ts
export class TaskDecomposer {
  private llmClient: APIClient;
  
  async decompose(task: Task): Promise<Decomposition> {
    const prompt = this.buildDecomposePrompt(task);
    
    const response = await this.llmClient.complete({
      model: 'anthropic/claude-sonnet-4-5', // 快速模型
      prompt,
      maxTokens: 2000,
      temperature: 0.1
    });
    
    return this.parseDecomposition(response);
  }
  
  private buildDecomposePrompt(task: Task): string {
    return `
任务: ${task.description}

请将此任务分解为可执行的子任务，返回 JSON 格式：
{
  "subtasks": [
    {
      "id": "1",
      "description": "子任务描述",
      "type": "research|implementation|review",
      "priority": "high|medium|low",
      "dependencies": []
    }
  ]
}

要求：
1. 每个子任务独立可执行
2. 标明任务依赖关系
3. 按优先级排序
`;
  }
}
```

#### Agent Coordinator

**职责**: 协调多个智能体的并发执行

**实现**:
```typescript
// src/orchestrator/agent-coordinator.ts
export class AgentCoordinator {
  private agentPool: AgentPool;
  private concurrencyController: ConcurrencyController;
  
  async execute(tasks: SubTask[]): Promise<ExecutionResult[]> {
    // 构建任务依赖图
    const dag = this.buildDAG(tasks);
    
    // 并发执行任务
    const results = await this.executeConcurrently(dag);
    
    return results;
  }
  
  private async executeConcurrently(
    dag: TaskDAG
  ): Promise<ExecutionResult[]> {
    const results: ExecutionResult[] = [];
    const queue = dag.getReadyTasks();
    
    while (queue.length > 0) {
      const task = queue.shift()!;
      
      // 控制并发
      await this.concurrencyController.acquire();
      
      // 执行任务
      const result = this.executeTask(task);
      
      // 释放并发
      this.concurrencyController.release();
      
      results.push(result);
      
      // 检查依赖是否完成
      dag.markComplete(task);
      queue.push(...dag.getReadyTasks());
    }
    
    return results;
  }
}
```

### 3. 监控层

#### Metrics Collector

**职责**: 收集性能指标

**指标类型**:
- Counter: 计数器（API 调用次数）
- Gauge: 瞬时值（内存使用）
- Histogram: 分布（API 延迟）

```typescript
// src/monitoring/metrics-collector.ts
export class MetricsCollector {
  private counters: Map<string, Counter> = new Map();
  private gauges: Map<string, Gauge> = new Map();
  private histograms: Map<string, Histogram> = new Map();
  
  increment(name: string, value = 1, tags = {}): void {
    let counter = this.counters.get(name);
    if (!counter) {
      counter = new Counter(name, tags);
      this.counters.set(name, counter);
    }
    counter.inc(value);
  }
  
  gauge(name: string, value: number, tags = {}): void {
    let gauge = this.gauges.get(name);
    if (!gauge) {
      gauge = new Gauge(name, tags);
      this.gauges.set(name, gauge);
    }
    gauge.set(value);
  }
  
  histogram(name: string, value: number, tags = {}): void {
    let histogram = this.histograms.get(name);
    if (!histogram) {
      histogram = new Histogram(name, tags);
      this.histograms.set(name, histogram);
    }
    histogram.observe(value);
  }
}
```

---

## 数据流设计

### API 请求流程

```
1. 用户请求
   ↓
2. Orchestrator 分解任务
   ↓
3. Agent Coordinator 分配智能体
   ↓
4. Agent 调用 API Facade
   ↓
5. API Facade 检查缓存
   ├─ 命中 → 返回缓存
   └─ 未命中 ↓
6. Circuit Breaker 检查
   ├─ 开启 → 返回错误
   └─ 关闭 ↓
7. Smart Router 选择客户端
   ↓
8. API Client 执行请求
   ↓
9. 成功 → 更新统计、缓存
   失败 → 记录失败、触发降级
```

### 状态更新流程

```
1. 任何组件需要更新状态
   ↓
2. 调用 StateManager.updateState()
   ↓
3. 应用更新函数
   ↓
4. 持久化到磁盘
   ↓
5. 通知订阅者
```

---

## 接口设计

### API Facade 接口

```typescript
// src/api/types.ts
export interface APIRequest {
  prompt: string;
  model?: string;
  maxTokens?: number;
  temperature?: number;
  tools?: Tool[];
  stream?: boolean;
}

export interface APIResponse {
  content: string;
  model: string;
  tokensUsed: number;
  latency: number;
  cached: boolean;
}

export interface APIFacade {
  callAPI(request: APIRequest): Promise<APIResponse>;
  callAPIStream(request: APIRequest): AsyncGenerator<APIResponse>;
  batchCallAPI(requests: APIRequest[]): Promise<APIResponse[]>;
}
```

### Orchestrator 接口

```typescript
// src/orchestrator/types.ts
export interface Task {
  id: string;
  description: string;
  context: Context;
  options?: TaskOptions;
}

export interface SubTask extends Task {
  type: 'research' | 'implementation' | 'review';
  priority: 'high' | 'medium' | 'low';
  dependencies: string[];
}

export interface Orchestrator {
  orchestrate(task: Task): Promise<ExecutionResult>;
  cancel(taskId: string): Promise<void>;
  getStatus(taskId: string): Promise<TaskStatus>;
}
```

---

## 错误处理策略

### 错误分类

```typescript
// src/core/errors.ts
export class OMOError extends Error {
  constructor(
    message: string,
    public code: ErrorCode,
    public recoverable: boolean = true
  ) {
    super(message);
  }
}

export enum ErrorCode {
  // API 错误
  API_TIMEOUT = 'API_TIMEOUT',
  API_RATE_LIMIT = 'API_RATE_LIMIT',
  API_QUOTA_EXCEEDED = 'API_QUOTA_EXCEEDED',
  API_INVALID_KEY = 'API_INVALID_KEY',
  
  // 缓存错误
  CACHE_MISS = 'CACHE_MISS',
  CACHE_CORRUPTED = 'CACHE_CORRUPTED',
  
  // Orchestrator 错误
  TASK_DECOMPOSITION_FAILED = 'TASK_DECOMPOSITION_FAILED',
  AGENT_EXECUTION_FAILED = 'AGENT_EXECUTION_FAILED',
  AGENT_TIMEOUT = 'AGENT_TIMEOUT',
  
  // 系统错误
  WORKER_CRASHED = 'WORKER_CRASHED',
  OUT_OF_MEMORY = 'OUT_OF_MEMORY',
  DISK_FULL = 'DISK_FULL'
}
```

### 错误恢复策略

```typescript
// src/core/error-recovery.ts
export class ErrorRecoveryManager {
  private strategies: Map<ErrorCode, RecoveryStrategy> = new Map();
  
  async handle(error: OMOError): Promise<RecoveryResult> {
    const strategy = this.strategies.get(error.code);
    
    if (!strategy || !error.recoverable) {
      return { success: false, action: 'abort' };
    }
    
    return await strategy.recover(error);
  }
  
  registerStrategy(code: ErrorCode, strategy: RecoveryStrategy): void {
    this.strategies.set(code, strategy);
  }
}

// 示例：API 限流恢复
const rateLimitStrategy: RecoveryStrategy = {
  async recover(error: OMOError) {
    // 等待并重试
    await sleep(60 * 1000); // 1 分钟
    return { success: true, action: 'retry' };
  }
};
```

---

## 性能优化

### 1. 连接池

```typescript
// src/api/connection-pool.ts
export class ConnectionPool {
  private pools: Map<string, Pool<APIClient>> = new Map();
  
  async acquire(provider: string): Promise<APIClient> {
    let pool = this.pools.get(provider);
    
    if (!pool) {
      pool = new Pool<APIClient>({
        create: () => this.createClient(provider),
        destroy: (client) => client.close(),
        max: 10,
        min: 2
      });
      
      this.pools.set(provider, pool);
    }
    
    return pool.acquire();
  }
  
  release(provider: string, client: APIClient): void {
    const pool = this.pools.get(provider);
    if (pool) {
      pool.release(client);
    }
  }
}
```

### 2. 批量处理

```typescript
// src/api/batch-processor.ts
export class BatchProcessor {
  private queue: APIRequest[] = [];
  private flushInterval: number = 100; // ms
  
  async add(request: APIRequest): Promise<APIResponse> {
    return new Promise((resolve, reject) => {
      this.queue.push({ request, resolve, reject });
      
      if (this.queue.length >= this.batchSize) {
        this.flush();
      }
    });
  }
  
  private async flush(): Promise<void> {
    const batch = this.queue.splice(0, this.batchSize);
    const requests = batch.map(b => b.request);
    
    try {
      const responses = await this.apiFacade.batchCallAPI(requests);
      
      batch.forEach((item, i) => {
        item.resolve(responses[i]);
      });
    } catch (error) {
      batch.forEach(item => {
        item.reject(error);
      });
    }
  }
}
```

---

## 测试策略

### 单元测试

```typescript
// src/api/cache-manager.test.ts
describe('CacheManager', () => {
  it('should return cached value', async () => {
    const cache = new CacheManager();
    const key = 'test-key';
    const value = { content: 'test', timestamp: Date.now() };
    
    await cache.set(key, value);
    const result = await cache.get(key);
    
    expect(result).toEqual(value);
  });
  
  it('should return null for expired cache', async () => {
    const cache = new CacheManager({ ttl: 1000 });
    const key = 'test-key';
    const value = { content: 'test', timestamp: Date.now() };
    
    await cache.set(key, value);
    await sleep(1100);
    
    const result = await cache.get(key);
    
    expect(result).toBeNull();
  });
});
```

### 集成测试

```typescript
// tests/integration/api-flow.test.ts
describe('API Flow Integration', () => {
  it('should handle full request lifecycle', async () => {
    const facade = new APIFacade();
    const request = {
      prompt: 'Hello, world!',
      model: 'anthropic/claude-haiku-4-5'
    };
    
    const response = await facade.callAPI(request);
    
    expect(response).toBeDefined();
    expect(response.content).toBeTruthy();
    expect(response.model).toBe(request.model);
  });
});
```

---

## 部署架构

### 插件安装流程

```
1. 用户运行 `opencode plugin install oh-my-opencode`
   ↓
2. npm 下载插件包
   ↓
3. 插件注册到 OpenCode
   ↓
4. 初始化配置
   ↓
5. 启动主进程和 Worker 进程
   ↓
6. 健康检查
   ↓
7. 插件就绪
```

---

## 总结

本架构设计实现了：

1. ✅ **轻量化** - 多进程隔离，主进程轻量
2. ✅ **模块化** - 清晰的职责划分
3. ✅ **可观测** - 完整的监控体系
4. ✅ **可扩展** - 易于添加新功能
5. ✅ **隔离性** - 插件崩溃不影响主程序

**下一步**: 阅读 [API 调用优化方案](../04-api-optimization/README.md)

---

**文档版本**: v1.0  
**最后更新**: 2026-01-19  
**架构师**: Dr. Chen Wei  
**审核状态**: 已审核
