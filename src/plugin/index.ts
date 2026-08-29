import type { Config, Plugin, PluginInput } from '@opencode-ai/plugin'
import {
  autoDetectLiteLLM,
  checkLiteLLMHealth,
  discoverLiteLLMModelInfo,
  discoverLiteLLMModels,
  normalizeBaseURL,
} from '../utils/litellm-api'
import type { LiteLLMModel, LiteLLMModelInfo, ReasoningEffort } from '../types'
import {
  buildModelV2,
  CHAT_SDK_NPM,
  pickTransport,
  toConfigModel,
  type TransportRouting,
} from './build-model'

const CHAT_PROVIDER_ID = 'litellm'
// Covers the sequential 3 s health check plus the parallel 15 s
// models/model-info fetch phase, with headroom.
const DISCOVERY_TIMEOUT_MS = 20000

interface ModelFilterOptions {
  include?: string
  exclude?: string
  upstreamProviders?: Set<string>
  group?: string
  autoCategories?: boolean
}

function formatProviderLabel(id: string): string {
  const parts = id.split(/[-_]/).filter(Boolean)
  return parts.map((p) => p.charAt(0).toUpperCase() + p.slice(1).toLowerCase()).join(' ')
}

/**
 * Automatically resolve a model's category ID and display label from its
 * explicit metadata (group/category/provider_name), upstream litellm_provider,
 * or ID prefix.
 */
export function resolveModelCategory(
  model: LiteLLMModel,
  info: LiteLLMModelInfo | undefined,
  baseProviderId: string,
): { id: string; label: string } {
  // 1. Explicit group / category declared in LiteLLM model_info
  const explicitGroup =
    model.group ??
    model.category ??
    info?.group ??
    info?.category ??
    info?.provider_name ??
    info?.provider
  if (typeof explicitGroup === 'string' && explicitGroup.trim()) {
    const raw = explicitGroup.trim()
    const slug = raw
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
    return { id: `${baseProviderId}-${slug}`, label: raw }
  }

  // 2. Upstream litellm_provider (openrouter, anthropic, ollama, groq, bedrock, etc.)
  const litellmProv = (info?.litellm_provider ?? model.litellm_provider ?? '').toLowerCase().trim()
  if (litellmProv && litellmProv !== 'openai' && litellmProv !== 'custom') {
    const label = formatProviderLabel(litellmProv)
    const slug = litellmProv
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
    return { id: `${baseProviderId}-${slug}`, label }
  }

  // 3. Provider namespace prefix in model id (e.g. "openrouter/anthropic/...", "ollama/llama3")
  const slashIdx = model.id.indexOf('/')
  if (slashIdx > 0) {
    const prefix = model.id.slice(0, slashIdx).trim().toLowerCase()
    if (prefix && prefix !== 'openai' && prefix !== 'custom') {
      const label = formatProviderLabel(prefix)
      const slug = prefix
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
      return { id: `${baseProviderId}-${slug}`, label }
    }
  }

  return { id: baseProviderId, label: 'Default' }
}

/**
 * Test if a string matches a pattern (treated as RegExp if valid, otherwise substring).
 */
function testPattern(pattern: string, text: string): boolean {
  try {
    const re = new RegExp(pattern, 'i')
    return re.test(text)
  } catch {
    return text.toLowerCase().includes(pattern.toLowerCase())
  }
}

/**
 * Evaluate if a model matches the provider's filtering options.
 */
function matchesModelFilter(
  model: LiteLLMModel,
  info: LiteLLMModelInfo | undefined,
  filter: ModelFilterOptions,
): boolean {
  const modelId = model.id

  if (filter.exclude && testPattern(filter.exclude, modelId)) {
    return false
  }

  if (filter.group) {
    const modelGroup =
      model.group ??
      model.category ??
      info?.group ??
      info?.category ??
      info?.provider_name ??
      info?.provider
    if (modelGroup !== filter.group) {
      return false
    }
  }

  if (filter.upstreamProviders && filter.upstreamProviders.size > 0) {
    const prov = (info?.litellm_provider ?? model.litellm_provider ?? '').toLowerCase()
    if (!filter.upstreamProviders.has(prov)) {
      return false
    }
  }

  if (filter.include) {
    return testPattern(filter.include, modelId)
  }

  return true
}

/**
 * Raw discovery results cached per baseURL so multiple providers pointing
 * to the same LiteLLM instance do not trigger duplicate network fetches.
 */
interface RawDiscoveryResult {
  discovered: LiteLLMModel[]
  infoByName: Map<string, LiteLLMModelInfo> | null
}

const rawDiscoveryCache = new Map<string, RawDiscoveryResult>()

/** A provider entry as it appears inside `config.provider`. */
type ProviderLike = Record<string, unknown>

/**
 * Helper to determine if a provider ID or its configured options indicate
 * compatibility with LiteLLM.
 */
function isLiteLLMProvider(
  providerId: string,
  options: Record<string, unknown>,
): boolean {
  if (providerId === CHAT_PROVIDER_ID) return true
  if (providerId.startsWith('litellm-') || providerId.startsWith('litellm_')) return true
  if (options.litellm === true) return true
  if (options.litellmCompatible === true) return true
  if (options['litellm-compatible'] === true) return true
  if (options.litellm_compatible === true) return true
  return false
}

/**
 * Read `customHeaders` from a provider options block.
 */
function readCustomHeaders(
  options: Record<string, unknown>,
): Record<string, string> | undefined {
  const raw = options.customHeaders
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const out: Record<string, string> = {}
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof v === 'string') out[k] = v
    }
    return Object.keys(out).length > 0 ? out : undefined
  }
  return undefined
}

/**
 * Read the routing policy, per-model overrides and reasoning/interleaved
 * shaping options off a provider's `options` block. Values that a config
 * typo turns into the wrong type degrade to `'auto'` (proxy-driven)
 * instead of breaking discovery.
 */
function readDiscoveryOptions(
  options: Record<string, unknown>,
): {
  routing: TransportRouting
  reasoningEfforts?: ReasoningEffort[]
  interleavedField?: string | false
  filter: ModelFilterOptions
} {
  const policy =
    options.transport === 'chat' || options.transport === 'responses' || options.transport === 'auto'
      ? options.transport
      : 'auto'
  const responsesApiModels = Array.isArray(options.responsesApiModels)
    ? options.responsesApiModels.filter((v): v is string => typeof v === 'string')
    : []
  const chatApiModels = Array.isArray(options.chatApiModels)
    ? options.chatApiModels.filter((v): v is string => typeof v === 'string')
    : []
  const rawEfforts = options.reasoningEfforts
  const reasoningEfforts = Array.isArray(rawEfforts)
    ? rawEfforts.filter(
        (e): e is ReasoningEffort =>
          typeof e === 'string' && ['low', 'medium', 'high', 'max'].includes(e),
      )
    : undefined
  const interleavedField =
    options.interleavedField === false
      ? false
      : typeof options.interleavedField === 'string'
        ? options.interleavedField
        : undefined

  const rawInclude = options.include ?? options.filter
  const include = typeof rawInclude === 'string' && rawInclude.trim() ? rawInclude.trim() : undefined
  const rawExclude = options.exclude
  const exclude = typeof rawExclude === 'string' && rawExclude.trim() ? rawExclude.trim() : undefined

  const rawProv = options.upstreamProvider ?? options.litellmProvider
  let upstreamProviders: Set<string> | undefined
  if (typeof rawProv === 'string' && rawProv.trim()) {
    upstreamProviders = new Set([rawProv.trim().toLowerCase()])
  } else if (Array.isArray(rawProv)) {
    const list = rawProv
      .filter((p): p is string => typeof p === 'string' && Boolean(p.trim()))
      .map((p) => p.trim().toLowerCase())
    if (list.length > 0) upstreamProviders = new Set(list)
  }

  const rawGroup = options.group ?? options.category
  const group = typeof rawGroup === 'string' && rawGroup.trim() ? rawGroup.trim() : undefined

  const hasExplicitFilter = Boolean(include || exclude || upstreamProviders || group || options._synthesized)
  const autoCategories =
    options.autoCategories === false || options.autoCategorize === false || hasExplicitFilter
      ? false
      : options.autoCategories === true || options.autoCategorize === true || true

  return {
    routing: {
      policy,
      responsesApiModels: new Set(responsesApiModels),
      chatApiModels: new Set(chatApiModels),
    },
    reasoningEfforts: reasoningEfforts && reasoningEfforts.length > 0 ? reasoningEfforts : undefined,
    interleavedField,
    filter: {
      include,
      exclude,
      upstreamProviders,
      group,
      autoCategories,
    },
  }
}

/**
 * True when the user configured at least one provider that points at an
 * HTTP endpoint. Used to decide whether zero-config auto-detection is
 * appropriate: creating a `litellm` provider when the user already named
 * their own gateway would silently duplicate providers.
 */
function hasConfiguredEndpoint(config: Config): boolean {
  for (const provider of Object.values(config.provider ?? {})) {
    const options = (provider?.options ?? {}) as Record<string, unknown>
    if (typeof options.baseURL === 'string' && options.baseURL) return true
  }
  return false
}

/**
 * Overlay metadata from `/v1/model/info` onto a `/v1/models` entry.
 * Fields already present on the lean entry win; the info block only
 * fills gaps (notably `mode`, which `/v1/models` omits for
 * database-defined models).
 */
function enrichModel(model: LiteLLMModel, info: LiteLLMModelInfo): LiteLLMModel {
  return {
    ...model,
    litellm_provider: model.litellm_provider ?? info.litellm_provider,
    group: model.group ?? info.group ?? info.category ?? info.provider_name ?? info.provider,
    mode: model.mode ?? info.mode,
    max_tokens: model.max_tokens ?? info.max_tokens,
    max_input_tokens: model.max_input_tokens ?? info.max_input_tokens,
    max_output_tokens: model.max_output_tokens ?? info.max_output_tokens,
    supports_function_calling: model.supports_function_calling ?? info.supports_function_calling,
    supports_vision: model.supports_vision ?? info.supports_vision,
    supports_reasoning: model.supports_reasoning ?? info.supports_reasoning,
    supports_pdf_input: model.supports_pdf_input ?? info.supports_pdf_input,
    supports_audio_input: model.supports_audio_input ?? info.supports_audio_input,
    supports_low_reasoning_effort: model.supports_low_reasoning_effort ?? info.supports_low_reasoning_effort,
    supports_medium_reasoning_effort: model.supports_medium_reasoning_effort ?? info.supports_medium_reasoning_effort,
    supports_high_reasoning_effort: model.supports_high_reasoning_effort ?? info.supports_high_reasoning_effort,
    supports_max_reasoning_effort: model.supports_max_reasoning_effort ?? info.supports_max_reasoning_effort,
  }
}

/**
 * LiteLLM Plugin for OpenCode.
 *
 * Uses the `config` hook to discover models from a LiteLLM proxy and
 * inject them into the provider's `models` map at startup.
 *
 * Why the `config` hook? OpenCode's `provider.models` hook — the canonical
 * plugin API for supplying models — only fires for providers present in
 * the models.dev catalog (it de-dupes against `database[]` before
 * user-config providers are merged; see opencode issue #25630). A custom
 * provider like `litellm` is never in that catalog, so the hook is silently
 * skipped. `config()` runs before OpenCode reads `cfg.provider` and
 * mutations are honored, which makes it the only reliable mechanism for
 * non-catalog providers on current releases.
 *
 * Configure the provider in your `opencode.json`:
 *
 * {
 *   "plugin": ["opencode-plugin-litellm@latest"],
 *   "provider": {
 *     "litellm": {
 *       "npm": "@ai-sdk/openai-compatible",
 *       "name": "LiteLLM (proxy)",
 *       "options": {
 *         "baseURL": "http://localhost:4000/v1",
 *         "apiKey": "{env:LITELLM_API_KEY}"
 *       }
 *     }
 *   }
 * }
 */
export const LiteLLMPlugin: Plugin = async (_input: PluginInput) => {
  return {
    config: async (config: Config) => {
      if (!config.provider) config.provider = {}
      const providers = config.provider as Record<string, ProviderLike>

      // Find all matching LiteLLM providers.
      const liteLLMProviders: Array<{ id: string; provider: ProviderLike }> = []
      for (const [id, provider] of Object.entries(providers)) {
        if (provider && typeof provider === 'object') {
          const options = (provider.options ?? {}) as Record<string, unknown>
          if (isLiteLLMProvider(id, options)) {
            liteLLMProviders.push({ id, provider })
          }
        }
      }

      // Zero-config auto-detection: only synthesize the default `litellm`
      // provider when the user hasn't configured any endpoint at all. If
      // they named their own provider, tell them how to opt in instead of
      // silently creating a duplicate.
      if (liteLLMProviders.length === 0) {
        if (hasConfiguredEndpoint(config)) {
          console.warn(
            `[opencode-litellm] No LiteLLM provider matched. Providers are treated as LiteLLM when their id starts with "litellm" or their options set "litellm": true. Add {"options": {"litellm": true}} to your provider to enable model discovery.`,
          )
          return
        }
        const provider = providers[CHAT_PROVIDER_ID] ?? {
          npm: CHAT_SDK_NPM,
          name: 'LiteLLM (proxy)',
          options: {},
          models: {},
        }
        if (!providers[CHAT_PROVIDER_ID]) providers[CHAT_PROVIDER_ID] = provider
        liteLLMProviders.push({ id: CHAT_PROVIDER_ID, provider })
      }

      // Discover and inject models for each matched provider.
      for (const { id: providerId, provider } of liteLLMProviders) {
        const options = (provider.options ?? {}) as Record<string, unknown>
        const configuredBase =
          typeof options.baseURL === 'string' ? options.baseURL : undefined
        const configuredKey =
          typeof options.apiKey === 'string' && options.apiKey
            ? options.apiKey
            : undefined
        const envKey =
          process.env.LITELLM_API_KEY ?? process.env.LITELLM_MASTER_KEY
        const apiKey = configuredKey ?? envKey
        const customHeaders = readCustomHeaders(options)
        const { routing, reasoningEfforts, interleavedField, filter } =
          readDiscoveryOptions(options)

        // Resolve base URL.
        let baseURL: string | null = null
        if (configuredBase) {
          baseURL = normalizeBaseURL(configuredBase)
        } else {
          baseURL = await autoDetectLiteLLM(apiKey, customHeaders)
        }

        if (!baseURL) {
          console.warn(
            `[opencode-litellm] No LiteLLM proxy found for provider "${providerId}". Configure options.baseURL or start LiteLLM on port 4000/8000/8080.`,
          )
          continue
        }

        const actualProvider = providers[providerId]
        if (!actualProvider.npm) actualProvider.npm = CHAT_SDK_NPM
        const defaultNpm =
          typeof actualProvider.npm === 'string' && actualProvider.npm
            ? actualProvider.npm
            : CHAT_SDK_NPM

        const providerOptions = (actualProvider.options ?? {}) as Record<string, unknown>
        if (typeof providerOptions.baseURL !== 'string') {
          providerOptions.baseURL = `${baseURL}/v1`
        }
        if (!Array.isArray(actualProvider.models)) {
          actualProvider.models = {}
        }
        const models = actualProvider.models as Record<string, unknown>

        // Discover models with a timeout that actually cancels the fetches.
        const controller = new AbortController()
        const work = async (signal: AbortSignal) => {
          let discovery = rawDiscoveryCache.get(baseURL!)

          if (!discovery) {
            if (!(await checkLiteLLMHealth(baseURL!, apiKey, customHeaders, signal))) {
              console.warn(
                `[opencode-litellm] LiteLLM appears offline or unauthorized for provider "${providerId}" at ${baseURL}`,
              )
              return
            }

            // `/v1/models` omits `mode` and capability metadata for
            // database-defined models, so fetch `/v1/model/info` alongside
            // it. The info call is best-effort: without it, classification
            // falls back to id heuristics.
            const [modelsResult, infoResult] = await Promise.allSettled([
              discoverLiteLLMModels(baseURL!, apiKey, customHeaders, signal),
              discoverLiteLLMModelInfo(baseURL!, apiKey, customHeaders, signal),
            ])

            if (modelsResult.status === 'rejected') {
              const error = modelsResult.reason
              console.warn(
                `[opencode-litellm] Model discovery failed for provider "${providerId}":`,
                error instanceof Error ? error.message : String(error),
              )
              return
            }

            const discovered = modelsResult.value
            let infoByName: Map<string, LiteLLMModelInfo> | null = null
            if (infoResult.status === 'fulfilled') {
              infoByName = infoResult.value
            } else {
              const reason = infoResult.reason
              console.warn(
                `[opencode-litellm] /v1/model/info unavailable for provider "${providerId}"; non-chat filtering and reasoning flags fall back to id heuristics:`,
                reason instanceof Error ? reason.message : String(reason),
              )
            }

            discovery = { discovered, infoByName }
            rawDiscoveryCache.set(baseURL!, discovery)
          }

          const { discovered, infoByName } = discovery

          if (discovered.length === 0) {
            console.warn(
              `[opencode-litellm] LiteLLM responded for provider "${providerId}" but exposed zero models.`,
            )
            return
          }

          const api = { id: providerId, url: `${baseURL}/v1`, npm: defaultNpm }
          let skipped = 0
          let filteredOut = 0
          let wildcards = 0
          let injected = 0
          const unmatched: string[] = []

          for (const model of discovered) {
            // Wildcard entries (`deepseek/*`) are access rules, not
            // callable models — invoking one sends a literal `*` upstream.
            if (model.id.includes('*')) {
              wildcards++
              continue
            }
            const info = infoByName?.get(model.id)
            if (infoByName && !info) unmatched.push(model.id)

            // Apply provider filter rules (include/exclude/upstreamProvider)
            if (!matchesModelFilter(model, info, filter)) {
              filteredOut++
              continue
            }

            // Determine target provider: either auto-categorized child or the current provider
            let targetProviderId = providerId
            let targetProvider = actualProvider
            let targetDefaultNpm = defaultNpm

            if (filter.autoCategories) {
              const cat = resolveModelCategory(model, info, providerId)
              targetProviderId = cat.id

              if (!providers[targetProviderId]) {
                const baseName =
                  typeof actualProvider.name === 'string' && actualProvider.name
                    ? actualProvider.name
                    : 'LiteLLM'

                const synthesizedOptions: Record<string, unknown> = {
                  ...providerOptions,
                  autoCategories: false,
                  autoCategorize: false,
                  _synthesized: true,
                }

                const explicitGroup =
                  model.group ??
                  model.category ??
                  info?.group ??
                  info?.category ??
                  info?.provider_name ??
                  info?.provider
                if (typeof explicitGroup === 'string' && explicitGroup.trim()) {
                  synthesizedOptions.group = explicitGroup.trim()
                } else {
                  const litellmProv = (info?.litellm_provider ?? model.litellm_provider ?? '').toLowerCase().trim()
                  if (litellmProv && litellmProv !== 'openai' && litellmProv !== 'custom') {
                    synthesizedOptions.upstreamProvider = litellmProv
                  }
                }

                providers[targetProviderId] = {
                  npm: defaultNpm,
                  name: `${cat.label} · ${baseName}`,
                  options: synthesizedOptions,
                  models: {},
                }
              }

              targetProvider = providers[targetProviderId]
              targetDefaultNpm =
                typeof targetProvider.npm === 'string' && targetProvider.npm
                  ? targetProvider.npm
                  : defaultNpm
            }

            if (!Array.isArray(targetProvider.models) && typeof targetProvider.models === 'object' && targetProvider.models !== null) {
              const targetModels = targetProvider.models as Record<string, unknown>
              // Don't overwrite user-curated entries.
              if (targetModels[model.id]) continue

              const enriched = info ? enrichModel(model, info) : model
              const modelV2 = buildModelV2(enriched, {
                providerID: targetProviderId,
                api: { id: targetProviderId, url: `${baseURL}/v1`, npm: targetDefaultNpm },
                transport: pickTransport(enriched, routing),
                reasoningEfforts,
                interleavedField,
              })
              if (!modelV2) {
                skipped++
                continue
              }

              targetModels[model.id] = toConfigModel(modelV2, targetDefaultNpm)
              injected++

              // If config.model was set to litellm/<model.id>, redirect it to targetProviderId/<model.id>
              if (typeof config.model === 'string') {
                if (config.model === `${providerId}/${model.id}`) {
                  config.model = `${targetProviderId}/${model.id}`
                }
              }
            }
          }

          if (unmatched.length > 0) {
            console.warn(
              `[opencode-litellm] /v1/model/info has no entry for ${unmatched.length} model(s) on provider "${providerId}"; ` +
                `classification uses id heuristics for: ${unmatched.slice(0, 5).join(', ')}` +
                (unmatched.length > 5 ? `, +${unmatched.length - 5} more` : ''),
            )
          }

          // If auto-categorization moved all models out of the parent provider and
          // no manual models exist, remove the empty parent provider
          if (filter.autoCategories && Object.keys(models).length === 0) {
            delete providers[providerId]
          }

          console.log(
            `[opencode-litellm] Discovered ${discovered.length} models for provider "${providerId}" from ${baseURL} ` +
              `(${injected} added` +
              (filter.autoCategories ? ', auto-categorized' : '') +
              (filteredOut > 0 ? `, ${filteredOut} filtered out` : '') +
              (skipped > 0 ? `, ${skipped} non-chat hidden` : '') +
              (wildcards > 0 ? `, ${wildcards} wildcard ignored` : '') +
              ')',
          )
        }

        await Promise.race([
          work(controller.signal),
          new Promise<void>((resolve) =>
            setTimeout(() => {
              controller.abort()
              resolve()
            }, DISCOVERY_TIMEOUT_MS),
          ),
        ])
      }
    },
  }
}