/**
 * Host-process side of event tasks: accepts `zpt:event-*` messages from the
 * main process, resolves a model selection, creates a task, starts its first
 * turn and reports the terminal outcome back to main.
 */

export interface HostServiceRegistry {
  getOptional<T>(token: unknown): T | undefined;
}

export interface HostTaskService {
  createTask(input: Record<string, unknown>): Promise<Record<string, unknown>>;
  sendPrompt(input: Record<string, unknown>): Promise<unknown>;
  onDynamicTaskTerminalOutcome(taskId: string): (
    listener: (event: { taskId: string; inputId?: string; outcome?: string }) => void,
  ) => {
    dispose?(): void;
  };
  setTaskUnread(input: Record<string, unknown>): Promise<unknown>;
  deleteTask?(input: Record<string, unknown>): Promise<unknown>;
}

export interface HostModelService {
  getView(options?: Record<string, unknown>): Promise<Record<string, unknown>>;
}

export interface HostPort {
  postMessage(message: unknown): void;
}

export interface HostBindings {
  taskToken: unknown;
  modelToken: unknown;
  getLocal(): HostServiceRegistry | null;
  port: HostPort;
}

interface HostInstallGlobal {
  __zcodeEventTasksHost?: { handle(message: unknown): Promise<void> };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}

function errorText(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  try {
    return JSON.stringify(error) ?? 'unknown error';
  } catch {
    return 'unknown error';
  }
}

function selectionOf(raw: unknown): Record<string, unknown> | undefined {
  if (!isRecord(raw)) return undefined;
  const providerId = optionalString(raw.providerId);
  const modelId = optionalString(raw.modelId);
  if (!providerId || !modelId) return undefined;
  const options = isRecord(raw.options) ? raw.options : undefined;
  const reasoningLevel = options ? optionalString(options.reasoningLevel) : undefined;
  return {
    providerId,
    modelId,
    ...(reasoningLevel ? { options: { reasoningLevel } } : {}),
  };
}

function providersOf(view: Record<string, unknown> | undefined): unknown[] {
  return view && Array.isArray(view.providers) ? view.providers : [];
}

function reasoningLevelsOf(
  providers: unknown[],
  providerId: string,
  modelId: string,
): { found: boolean; levels: string[] } {
  for (const provider of providers) {
    if (!isRecord(provider) || provider.providerId !== providerId) continue;
    const models = Array.isArray(provider.models) ? provider.models : [];
    for (const model of models) {
      if (!isRecord(model) || model.modelId !== modelId) continue;
      const config = isRecord(model.config) ? model.config : undefined;
      const optionSpecs = config && isRecord(config.optionSpecs) ? config.optionSpecs : undefined;
      const reasoningSpec =
        optionSpecs && isRecord(optionSpecs.reasoningLevel) ? optionSpecs.reasoningLevel : undefined;
      const levels =
        reasoningSpec && Array.isArray(reasoningSpec.values)
          ? reasoningSpec.values.filter((item): item is string => typeof item === 'string')
          : [];
      return { found: true, levels };
    }
    return { found: false, levels: [] };
  }
  return { found: false, levels: [] };
}

/**
 * Complete a provider/model pair with a reasoning level. ZCode's own default
 * for a newly selected model is the last entry of `optionSpecs.reasoningLevel.values`.
 */
function completeSelection(
  base: { providerId: string; modelId: string },
  providers: unknown[],
  explicitLevel: string | undefined,
  label = '模型',
): Record<string, unknown> {
  const spec = reasoningLevelsOf(providers, base.providerId, base.modelId);
  if (!spec.found) {
    throw new Error(`找不到${label}：${base.providerId}/${base.modelId}`);
  }
  let level = explicitLevel;
  if (level) {
    if (!spec.levels.includes(level)) {
      throw new Error(
        `${label} ${base.providerId}/${base.modelId} 不支持思考档位 ${level}；可用档位：${
          spec.levels.length > 0 ? spec.levels.join(', ') : '无'
        }`,
      );
    }
  } else if (spec.levels.length > 0) {
    level = spec.levels[spec.levels.length - 1];
  }
  return {
    providerId: base.providerId,
    modelId: base.modelId,
    ...(level ? { options: { reasoningLevel: level } } : {}),
  };
}

async function resolveSelection(
  modelService: HostModelService | undefined,
  wanted: Record<string, unknown> | undefined,
): Promise<Record<string, unknown> | undefined> {
  if (!modelService) return wanted;
  if (!wanted) {
    let view: Record<string, unknown> | undefined;
    try {
      view = await modelService.getView();
    } catch (error) {
      throw new Error(errorText(error));
    }
    const preferred = selectionOf(view?.preferredSelection);
    if (!preferred) {
      throw new Error('当前没有可用的模型供应商和模型，请先在 ZCode 中登录或配置模型');
    }
    if (isRecord(preferred.options) && optionalString(preferred.options.reasoningLevel)) {
      return preferred;
    }
    const providerId = String(preferred.providerId);
    const modelId = String(preferred.modelId);
    const spec = reasoningLevelsOf(providersOf(view), providerId, modelId);
    if (!spec.found) return preferred;
    return completeSelection({ providerId, modelId }, providersOf(view), undefined, '默认模型');
  }

  let view: Record<string, unknown> | undefined;
  let viewError: unknown;
  try {
    view = await modelService.getView({ selection: wanted });
  } catch (error) {
    viewError = error;
  }
  const explicitLevel =
    (isRecord(wanted.options) ? optionalString(wanted.options.reasoningLevel) : undefined) ?? undefined;
  if (view) {
    const effective = selectionOf(view.effectiveSelection);
    const issue = typeof view.selectionIssue === 'string' ? view.selectionIssue : undefined;
    if (effective) {
      if (!issue) return effective;
      if (issue === 'reasoning-level-missing' || issue === 'reasoning-level-not-supported') {
        const effectiveLevel = isRecord(effective.options)
          ? optionalString(effective.options.reasoningLevel)
          : undefined;
        return completeSelection(
          { providerId: String(effective.providerId), modelId: String(effective.modelId) },
          providersOf(view),
          explicitLevel ?? effectiveLevel,
        );
      }
    }
    if (issue === 'provider-not-found' || issue === 'model-not-found') {
      throw new Error(`找不到模型：${String(wanted.providerId)}/${String(wanted.modelId)}`);
    }
    if (issue === 'account-connection-unavailable') {
      throw new Error('所选账号当前没有可用连接，请重新选择模型');
    }
    if (issue === 'selection-missing') {
      throw new Error('缺少模型选择');
    }
  } else {
    try {
      view = await modelService.getView();
    } catch (fallbackError) {
      viewError = viewError ?? fallbackError;
    }
  }
  const providers = providersOf(view);
  if (providers.length === 0 && viewError !== undefined) {
    throw new Error(errorText(viewError));
  }
  return completeSelection(
    { providerId: String(wanted.providerId), modelId: String(wanted.modelId) },
    providers,
    explicitLevel,
  );
}

function mapProviders(view: Record<string, unknown> | undefined): unknown[] {
  const providers = providersOf(view);
  const output: unknown[] = [];
  for (const provider of providers) {
    if (!isRecord(provider)) continue;
    const providerId = optionalString(provider.providerId);
    if (!providerId) continue;
    const models: unknown[] = [];
    const rawModels = Array.isArray(provider.models) ? provider.models : [];
    for (const model of rawModels) {
      if (!isRecord(model)) continue;
      const modelId = optionalString(model.modelId);
      if (!modelId) continue;
      const config = isRecord(model.config) ? model.config : undefined;
      const optionSpecs = config && isRecord(config.optionSpecs) ? config.optionSpecs : undefined;
      const reasoningSpec =
        optionSpecs && isRecord(optionSpecs.reasoningLevel) ? optionSpecs.reasoningLevel : undefined;
      const reasoningLevels =
        reasoningSpec && Array.isArray(reasoningSpec.values)
          ? reasoningSpec.values.filter((item): item is string => typeof item === 'string')
          : [];
      const defaultReasoningLevel =
        (reasoningSpec ? optionalString(reasoningSpec.default) : undefined) ??
        reasoningLevels[reasoningLevels.length - 1];
      models.push({
        modelId,
        reasoningLevels,
        ...(defaultReasoningLevel ? { defaultReasoningLevel } : {}),
      });
    }
    if (models.length === 0) continue;
    output.push({
      providerId,
      ...(optionalString(provider.providerName)
        ? { providerName: optionalString(provider.providerName) }
        : {}),
      models,
    });
  }
  return output;
}

export default function install(host: HostBindings, _data: unknown): void {
  const globalScope = globalThis as HostInstallGlobal;
  const post = (message: unknown): void => {
    try {
      host.port.postMessage(message);
    } catch {
      // A closed port means main went away; nothing to report.
    }
  };
  const runCache = new Map<string, { promise: Promise<{ taskId: string; sessionId: string }> }>();

  const handleModels = async (message: Record<string, unknown>): Promise<void> => {
    const requestId = optionalString(message.requestId);
    try {
      const services = host.getLocal();
      if (!services) throw new Error('Local Host services are not initialized.');
      const modelService = services.getOptional<HostModelService>(host.modelToken);
      if (!modelService) throw new Error('目标 Host Model Selection service 未初始化');
      const view = await modelService.getView();
      const preferred = selectionOf(view?.preferredSelection);
      post({
        type: 'zpt:event-models-result',
        ...(requestId ? { requestId } : {}),
        ok: true,
        providers: mapProviders(view),
        ...(preferred ? { preferredSelection: preferred } : {}),
      });
    } catch (error) {
      post({
        type: 'zpt:event-models-result',
        ...(requestId ? { requestId } : {}),
        ok: false,
        error: errorText(error),
      });
    }
  };

  const startRunOnce = async (
    message: Record<string, unknown>,
    runId: string,
  ): Promise<{ taskId: string; sessionId: string }> => {
    const task = isRecord(message.task) ? message.task : undefined;
    if (!task) throw new Error('缺少任务数据');
    const workspacePath = optionalString(task.workspacePath);
    if (!workspacePath) throw new Error('事件任务缺少 workspacePath');
    const workspaceIdentity = optionalString(task.workspaceIdentity);
    const projectId = optionalString(task.projectId);
    const prompt = typeof message.prompt === 'string' ? message.prompt : '';
    if (!prompt.trim()) throw new Error('事件任务的提示词为空');
    const services = host.getLocal();
    if (!services) throw new Error('Local Host services are not initialized.');
    const taskService = services.getOptional<HostTaskService>(host.taskToken);
    if (!taskService) throw new Error('ZCode task service is not initialized.');
    const modelService = services.getOptional<HostModelService>(host.modelToken);
    const wanted = selectionOf(task.modelSelection);
    const selection = await resolveSelection(modelService, wanted);
    const mode = optionalString(task.mode);
    const created = await taskService.createTask({
      ...(projectId ? { projectId } : {}),
      workspacePath,
      ...(workspaceIdentity ? { workspaceIdentity } : {}),
      ...(selection ? { modelSelection: selection } : {}),
      ...(mode ? { mode } : {}),
    });
    const taskId = optionalString(created.taskId) ?? optionalString(created.sessionId);
    if (!taskId) throw new Error('创建会话未返回 taskId');
    const traceId = runId;
    let settled = false;
    let subscription: { dispose?(): void } | undefined;
    const dispose = (): void => {
      try {
        subscription?.dispose?.();
      } catch {
        // The listener may already be gone.
      }
      subscription = undefined;
    };
    try {
      subscription = taskService.onDynamicTaskTerminalOutcome(taskId)((event) => {
        if (settled) return;
        if (event.inputId && event.inputId !== traceId) return;
        settled = true;
        dispose();
        try {
          void taskService
            .setTaskUnread({
              taskId,
              workspacePath,
              ...(workspaceIdentity ? { workspaceIdentity } : {}),
              unread: true,
            })
            .catch(() => undefined);
        } catch {
          // Unread marking is best effort.
        }
        post({
          type: 'zpt:event-run-finished',
          runId,
          taskId,
          outcome: event.outcome === 'succeeded' ? 'succeeded' : 'failed',
        });
      });
      if (settled) dispose();
      await taskService.sendPrompt({
        taskId,
        traceId,
        content: prompt,
        clientMode: 'desktop-continuous',
      });
    } catch (error) {
      settled = true;
      dispose();
      try {
        await taskService.deleteTask?.({
          taskId,
          workspacePath,
          ...(workspaceIdentity ? { workspaceIdentity } : {}),
        });
      } catch {
        // Removing a half-created task is best effort.
      }
      throw error;
    }
    return { taskId, sessionId: taskId };
  };

  const handleRun = async (message: Record<string, unknown>): Promise<void> => {
    const runId = optionalString(message.runId);
    if (!runId) throw new Error('缺少 runId');
    let entry = runCache.get(runId);
    if (!entry) {
      entry = { promise: startRunOnce(message, runId) };
      runCache.set(runId, entry);
      if (runCache.size > 200) {
        const oldest = runCache.keys().next().value;
        if (oldest !== undefined && oldest !== runId) runCache.delete(oldest);
      }
    }
    let result: { taskId: string; sessionId: string };
    try {
      result = await entry.promise;
    } catch (error) {
      runCache.delete(runId);
      throw error;
    }
    post({
      type: 'zpt:event-run-result',
      runId,
      ok: true,
      taskId: result.taskId,
      sessionId: result.sessionId,
    });
  };

  globalScope.__zcodeEventTasksHost = {
    async handle(message: unknown): Promise<void> {
      if (!isRecord(message)) return;
      if (message.type === 'zpt:event-models') return handleModels(message);
      if (message.type === 'zpt:event-run') return handleRun(message);
    },
  };
}
