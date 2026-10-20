import {
  AIError,
  type AIErrorCode,
  type AIProvider,
  type CapabilityId,
  type CapabilityMap,
  type InvokeOptions
} from '../ai-contract'
import { validateCustomConfig, type AIProviderState } from './aiProvider'

export type OfflineReason = 'provider_offline' | 'network_offline' | 'custom_config_invalid'

export interface OfflineStatus {
  offline: boolean
  reason: OfflineReason | null
}

function resolveOnline(env?: { online?: boolean }): boolean {
  if (env && typeof env.online === 'boolean') {
    return env.online
  }
  if (typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean') {
    return navigator.onLine
  }
  return true
}

export function getOfflineStatus(
  state: AIProviderState,
  env?: { online?: boolean }
): OfflineStatus {
  if (state.type === 'offline') {
    return { offline: true, reason: 'provider_offline' }
  }

  if (state.type === 'custom' && validateCustomConfig(state.custom) !== '') {
    return { offline: true, reason: 'custom_config_invalid' }
  }

  const isOnline = resolveOnline(env)
  if (!isOnline) {
    return { offline: true, reason: 'network_offline' }
  }

  return { offline: false, reason: null }
}

export type AIFailureClass = AIErrorCode | 'offline' | 'unknown'

export function classifyAIFailure(
  error: unknown,
  env?: { online?: boolean }
): AIFailureClass {
  if (error instanceof AIError) {
    return error.code
  }

  const isOnline = resolveOnline(env)
  if (!isOnline) {
    return 'offline'
  }

  return 'unknown'
}

export function createOfflineGuardedProvider(
  inner: AIProvider,
  getStatus: () => OfflineStatus
): AIProvider {
  return {
    get id(): string {
      return inner.id
    },
    get model(): string | null {
      return inner.model
    },
    get capabilities(): ReadonlySet<CapabilityId> {
      const status = getStatus()
      if (status.offline) {
        return new Set<CapabilityId>()
      }
      return inner.capabilities
    },
    get allowsBackgroundWork(): boolean {
      const status = getStatus()
      if (status.offline) {
        return false
      }
      return inner.allowsBackgroundWork
    },
    invoke<C extends CapabilityId>(
      cap: C,
      input: CapabilityMap[C]['input'],
      opts?: InvokeOptions
    ): Promise<CapabilityMap[C]['output']> {
      const status = getStatus()
      if (status.offline) {
        return Promise.reject(
          new AIError('unavailable', `AI provider is offline: ${status.reason ?? 'unknown'}`)
        )
      }
      return inner.invoke(cap, input, opts)
    }
  }
}
