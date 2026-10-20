import {
  AIError,
  type AIErrorCode,
  type AIProvider,
  type CapabilityId,
  type CapabilityMap,
  type InvokeOptions
} from '../ai-contract'
import { requestCPA, CPARequestError, type CPARequestOptions } from './cpa'

export function singleSentenceRequest(text: string): CPARequestOptions {
  return {
    messages: [
      {
        role: 'system',
        content:
          '你是一位精通大学英语六级(CET-6)的翻译专家。不得输出思考过程或思考标签。请将用户给出的英文单句翻译成准确、自然、通顺的中文。只输出翻译后的中文句子，严禁输出任何发音、拼音、解释或多余符号。'
      },
      { role: 'user', content: text.trim() }
    ]
  }
}

export function toAIError(error: unknown): AIError {
  if (error instanceof AIError) return error
  let code: AIErrorCode = 'unavailable'
  const msg = error instanceof Error ? error.message : String(error ?? '')
  if (error instanceof CPARequestError && error.isTimeout) {
    code = 'timeout'
  } else if (/HTTP\s+(?:401|403)\b/.test(msg)) {
    code = 'unauthorized'
  } else if (/HTTP\s+429\b/.test(msg)) {
    code = 'rate_limited'
  }
  return new AIError(code, msg || code, { cause: error })
}

export interface CPAProviderOptions {
  id: string
  model: string
  request?: (options: CPARequestOptions) => Promise<string>
}

export function createCPAProvider(options: CPAProviderOptions): AIProvider {
  const capabilities = new Set<CapabilityId>([
    'chat',
    'translate.sentence',
    'translate.sentences',
    'translate.word'
  ])
  const request = options.request ?? requestCPA

  return {
    id: options.id,
    model: options.model,
    capabilities,
    allowsBackgroundWork: true,
    async invoke<C extends CapabilityId>(
      cap: C,
      input: CapabilityMap[C]['input'],
      _opts?: InvokeOptions
    ): Promise<CapabilityMap[C]['output']> {
      if (!capabilities.has(cap)) {
        throw new AIError('unavailable', `CPAProvider does not support capability: ${cap}`)
      }

      try {
        if (cap === 'chat') {
          const chatInput = input as CapabilityMap['chat']['input']
          const req: CPARequestOptions = {
            messages: chatInput.messages,
            ...(chatInput.responseFormat
              ? { response_format: { type: chatInput.responseFormat } }
              : {}),
            ...(chatInput.reasoningEffort
              ? { reasoning_effort: chatInput.reasoningEffort }
              : {}),
            ...(chatInput.maxTokens !== undefined ? { max_tokens: chatInput.maxTokens } : {}),
            ...(chatInput.timeoutMs !== undefined ? { timeoutMs: chatInput.timeoutMs } : {})
          }
          const res = await request(req)
          return res as CapabilityMap[C]['output']
        }

        if (cap === 'translate.sentence') {
          const item = input as CapabilityMap['translate.sentence']['input']
          const res = await request(singleSentenceRequest(item.text.trim()))
          return res.trim() as CapabilityMap[C]['output']
        }

        if (cap === 'translate.sentences') {
          const batchInput = input as CapabilityMap['translate.sentences']['input']
          const contextHint = batchInput.contextHint || '英语六级阅读与试题'
          const messages: CPARequestOptions['messages'] = [
            {
              role: 'system',
              content: `你是一位精通大学英语六级(CET-6)试题与阅读的专业翻译专家。不得输出思考过程或思考标签。直接输出最终译文结果。\n当前翻译内容所属场景：${contextHint}。\n用户会提供一组需要翻译的英文句子、题干或选项，每条前带有编号标签如 [ITEM_1]、[ITEM_2]...\n请在试题与语境下，准确、通顺、自然地将其翻译成中文。\n\n【输出格式要求】：\n严格按行输出，每行格式为：\n[ITEM_序号] 对应的中文译文\n\n注意：\n1. 保持一一对应，严禁合并或遗漏。\n2. 严禁输出任何发音、拼音、语法分析、多余的开场白或解释。只输出对应编号与译文。`
            },
            {
              role: 'user',
              content: batchInput.items.map((item, index) => `[ITEM_${index + 1}] ${item.text}`).join('\n')
            }
          ]
          const res = await request({ messages })
          const out: Record<string, string> = {}
          for (const line of res.split('\n')) {
            const match = line.trim().match(/^\[ITEM_(\d+)\]\s*(.+)$/)
            if (!match) continue
            const idx = Number(match[1]) - 1
            const item = batchInput.items[idx]
            const translation = match[2].trim()
            if (item && translation) {
              out[item.id] = translation
            }
          }
          return out as CapabilityMap[C]['output']
        }

        if (cap === 'translate.word') {
          const wordInput = input as CapabilityMap['translate.word']['input']
          const userContent = wordInput.context
            ? `单词：${wordInput.word}\n语境：${wordInput.context}`
            : `单词：${wordInput.word}`
          const messages: CPARequestOptions['messages'] = [
            {
              role: 'system',
              content:
                '你是一位精通大学英语六级(CET-6)的词汇专家。请结合所给语境，只输出该单词最准确简明的中文释义。不得输出思考过程、发音、例句或多余解释。'
            },
            { role: 'user', content: userContent }
          ]
          const res = await request({ messages })
          return res.trim() as CapabilityMap[C]['output']
        }

        throw new AIError('unavailable', `Unsupported capability: ${cap}`)
      } catch (error) {
        throw toAIError(error)
      }
    }
  }
}
