import { shallowRef, computed, type ComputedRef } from 'vue'
import { providerState, type AIProviderState, validateCustomConfig } from './aiProvider'
import { CPA_MODEL } from './cpa'
import { type AIProvider, type CapabilityId, NullAIProvider, providerSupports } from '../ai-contract'
import { createCPAProvider } from './cpaProvider'

export function resolveAIProvider(state: AIProviderState): AIProvider {
  if (state.type === 'offline') {
    return new NullAIProvider()
  }
  if (state.type === 'custom') {
    if (validateCustomConfig(state.custom) !== '') {
      return new NullAIProvider()
    }
    return createCPAProvider({
      id: 'byok:openai-compatible',
      model: state.custom.model
    })
  }
  if (state.type === 'default') {
    return createCPAProvider({
      id: 'builtin:cpa',
      model: CPA_MODEL
    })
  }
  return new NullAIProvider()
}

const providerOverride = shallowRef<AIProvider | null>(null)

let cachedState: AIProviderState | null = null
let cachedResolvedProvider: AIProvider | null = null

const resolvedProvider = computed<AIProvider>(() => {
  const state = providerState.value
  if (cachedState === state && cachedResolvedProvider) {
    return cachedResolvedProvider
  }
  cachedState = state
  cachedResolvedProvider = resolveAIProvider(state)
  return cachedResolvedProvider
})

const activeProvider = computed<AIProvider>(() => {
  return providerOverride.value ?? resolvedProvider.value
})

export function setAIProviderOverride(provider: AIProvider | null): void {
  providerOverride.value = provider
}

export function getAIProvider(): AIProvider {
  return activeProvider.value
}

export function useCapability(cap: CapabilityId): ComputedRef<boolean> {
  return computed(() => providerSupports(activeProvider.value, cap))
}

export function canUseCapability(cap: CapabilityId): boolean {
  return providerSupports(activeProvider.value, cap)
}
