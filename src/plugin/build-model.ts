import type { Model as ModelV2 } from '@opencode-ai/sdk/v2'
import type { LiteLLMModel, ReasoningEffort, Transport } from '../types'
import {
  categorizeModel,
  formatModelName,
  requiresResponsesAPI,
} from '../utils/format-model-name'

/**
 * SDK npm the AI-SDK uses to talk to a given transport:
 *
 * - `chat`      → `@ai-sdk/openai-compatible` (speaks `/v1/chat/completions`)
 * - `responses` → `@ai-sdk/openai` (speaks `/v1/responses`, required for
 *                OpenAI reasoning-tier models that combine tool calls with
 *                `reasoning_effort`)
 */
export const CHAT_SDK_NPM = '@ai-sdk/openai-compatible'
export const RESPONSES_SDK_NPM = '@ai-sdk/openai'

export function sdkNpmForTransport(transport: Transport): string {
  return transport === 'responses' ? RESPONSES_SDK_NPM : CHAT_SDK_NPM
}

/**
 * Options that shape how a discovered LiteLLM model becomes an OpenCode
 * entry.
 */
export interface BuildModelOptions {
  providerID: string
  /** Base api for the provider; `api.npm` is overridden per transport. */
  api: { id: string; url: string; npm: string }
  /** The transport this specific model should be invoked through. */
  transport: Transport
  /** Explicit reasoning-effort list; falls back to proxy-reported flags. */
  reasoningEfforts?: ReasoningEffort[]
  /** Field name for interleaved reasoning; `false` disables it. */
  interleavedField?: string | false
}

/**
 * User-facing routing overrides for the transport decision. Options are
 * read from `provider.litellm.options`.
 */
export interface TransportRouting {
  policy: Transport | 'auto'
  responsesApiModels: ReadonlySet<string>
  chatApiModels: ReadonlySet<string>
}

/**
 * Decide which transport a model must be invoked through. Order of
 * precedence (highest first):
 *
 *   1. Explicit allowlist `responsesApiModels`        → 'responses'
 *   2. Explicit denylist  `chatApiModels`             → 'chat'
 *   3. Global policy `transport: 'chat' | 'responses'`
 *   4. Heuristic {@link requiresResponsesAPI}         → 'responses' | 'chat'
 *
 * The heuristic itself prefers the proxy-reported `mode === 'responses'`
 * and only falls back to id-name parsing (`gpt-5*`, `o1|o3|o4*`) when the
 * proxy carries no mode metadata.
 */
export function pickTransport(model: LiteLLMModel, routing: TransportRouting): Transport {
  if (routing.responsesApiModels.has(model.id)) return 'responses'
  if (routing.chatApiModels.has(model.id)) return 'chat'
  if (routing.policy === 'chat') return 'chat'
  if (routing.policy === 'responses') return 'responses'
  return requiresResponsesAPI(model) ? 'responses' : 'chat'
}

/**
 * Map of effort level → the LiteLLM capability flag that declares it.
 * Used to build the picker's reasoning-effort variants strictly from
 * what the proxy reports via `/v1/model/info` — no name estimation.
 */
const REASONING_EFFORT_FLAG: Record<ReasoningEffort, keyof LiteLLMModel> = {
  low: 'supports_low_reasoning_effort',
  medium: 'supports_medium_reasoning_effort',
  high: 'supports_high_reasoning_effort',
  max: 'supports_max_reasoning_effort',
}

const ALL_REASONING_EFFORTS: ReasoningEffort[] = [
  'low',
  'medium',
  'high',
  'max',
]

/**
 * Build the OpenCode `variants` map for a reasoning model: one entry per
 * effort level, each carrying `{ reasoningEffort }`.
 *
 * - If `forcedEfforts` is set, use it verbatim (an explicit override for
 *   proxies that don't publish per-model effort flags).
 * - Otherwise read the model's `supports_*_reasoning_effort` flags. If the
 *   proxy reported none, fall back to `['low', 'medium', 'high']`.
 *
 * Only called for models the proxy reports as reasoning-capable.
 */
export function buildVariants(
  model: LiteLLMModel,
  forcedEfforts?: ReasoningEffort[],
): Record<string, { reasoningEffort: ReasoningEffort }> | undefined {
  if (!model.supports_reasoning) return undefined

  const efforts =
    forcedEfforts && forcedEfforts.length > 0
      ? forcedEfforts
      : ALL_REASONING_EFFORTS.filter(
          (effort) => model[REASONING_EFFORT_FLAG[effort]] === true,
        )
  const list =
    efforts.length > 0 ? efforts : (['low', 'medium', 'high'] as ReasoningEffort[])

  const variants: Record<string, { reasoningEffort: ReasoningEffort }> = {}
  for (const effort of list) {
    variants[effort] = { reasoningEffort: effort }
  }
  return variants
}

/**
 * Build the canonical OpenCode V2 `Model` entry for a discovered LiteLLM
 * model. Returns `null` for models that can't be used as primary chat
 * models (embedding / image / audio / unknown modes like `rerank`).
 *
 * This is the single source of truth; {@link toConfigModel} flattens it to
 * the config-file shape that the `config` hook injects.
 */
export function buildModelV2(model: LiteLLMModel, options: BuildModelOptions): ModelV2 | null {
  if (categorizeModel(model) !== 'chat') return null

  const { providerID, api, transport, reasoningEfforts, interleavedField } = options
  const reasoning = !!model.supports_reasoning
  // Interleaved reasoning is only attached when the proxy reports the model
  // as reasoning-capable — never guessed from the model id. The reasoning
  // field name is either explicitly configured or the documented default
  // under which LiteLLM streams reasoning text (`reasoning_content`).
  const interleaved: ModelV2['capabilities']['interleaved'] =
    reasoning && interleavedField !== false
      ? { field: (interleavedField ?? 'reasoning_content') as 'reasoning_content' }
      : false

  const variants = reasoning ? buildVariants(model, reasoningEfforts) : undefined
  const hasVariants = variants && Object.keys(variants).length > 0

  return {
    id: model.id,
    providerID,
    api: {
      ...api,
      npm: sdkNpmForTransport(transport),
    },
    name: formatModelName(model),
    capabilities: {
      temperature: true,
      reasoning,
      attachment: !!model.supports_vision,
      toolcall: !!model.supports_function_calling,
      input: {
        text: true,
        audio: !!model.supports_audio_input,
        image: !!model.supports_vision,
        video: false,
        pdf: !!model.supports_pdf_input,
      },
      output: {
        text: true,
        audio: false,
        image: false,
        video: false,
        pdf: false,
      },
      interleaved,
    },
    cost: {
      input: 0,
      output: 0,
      cache: { read: 0, write: 0 },
    },
    limit: {
      context: model.max_input_tokens ?? model.max_tokens ?? 0,
      input: model.max_input_tokens,
      output: model.max_output_tokens ?? model.max_tokens ?? 0,
    },
    status: 'active',
    options: {},
    headers: {},
    release_date: '',
    ...(hasVariants ? { variants } : {}),
  }
}

/**
 * Convert a canonical {@link ModelV2} into the flattened config-file schema
 * (`ProviderConfig.models[id]`) expected by the `config` hook. `limit` is
 * only emitted when the proxy reported real token numbers — `0` from
 * {@link buildModelV2} means "unknown" and must not be shipped as a tiny
 * context window.
 *
 * `defaultNpm` is the provider-level SDK; the per-model `provider.npm`
 * override is only emitted when the transport requires a different SDK
 * (i.e. responses models get `@ai-sdk/openai`).
 */
export function toConfigModel(
  modelV2: ModelV2,
  defaultNpm: string = CHAT_SDK_NPM,
): Record<string, unknown> {
  const entry: Record<string, unknown> = {
    name: modelV2.name,
  }

  if (modelV2.capabilities.reasoning) entry.reasoning = true
  if (modelV2.capabilities.toolcall) entry.tool_call = true
  if (modelV2.capabilities.attachment) entry.attachment = true
  if (typeof modelV2.capabilities.interleaved === 'object') {
    entry.interleaved = modelV2.capabilities.interleaved
  }

  if (modelV2.limit.context > 0 || modelV2.limit.output > 0) {
    const limit: Record<string, number> = { context: modelV2.limit.context }
    if (modelV2.limit.output > 0) limit.output = modelV2.limit.output
    if (modelV2.limit.input !== undefined && modelV2.limit.input !== 0) {
      limit.input = modelV2.limit.input
    }
    entry.limit = limit
  }

  const extraInput: string[] = []
  const input = modelV2.capabilities.input
  if (input.image) extraInput.push('image')
  if (input.pdf) extraInput.push('pdf')
  if (input.audio) extraInput.push('audio')
  if (extraInput.length > 0) {
    entry.modalities = { input: ['text', ...extraInput], output: ['text'] }
  }

  if (modelV2.variants && Object.keys(modelV2.variants).length > 0) {
    entry.variants = modelV2.variants
  }

  if (modelV2.api.npm !== defaultNpm) {
    entry.provider = { npm: modelV2.api.npm }
  }

  return entry
}