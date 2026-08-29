// Core types for the LiteLLM OpenCode plugin

/**
 * A single model entry returned by LiteLLM's `/v1/models` endpoint.
 * LiteLLM follows the OpenAI-compatible schema.
 */
export interface LiteLLMModel {
  id: string
  object: string
  created?: number
  owned_by?: string
  /**
   * LiteLLM-specific extension. Some deployments include the underlying
   * provider (e.g. "openai", "anthropic", "bedrock") here.
   */
  litellm_provider?: string
  /** Custom grouping/category tag configured on LiteLLM model_info. */
  group?: string
  category?: string
  /**
   * Optional capability metadata. Present on `/v1/models` only for some
   * deployments; reliably available via `/v1/model/info` and merged onto
   * the discovered entry by the plugin.
   *
   * Newer LiteLLM versions may expose `'responses'` here for models
   * that must be routed through the OpenAI Responses API rather than
   * `/v1/chat/completions` (e.g. `gpt-5*`, `o1/o3/o4*` with reasoning).
   */
  mode?: string
  max_tokens?: number
  max_input_tokens?: number
  max_output_tokens?: number
  supports_function_calling?: boolean
  supports_vision?: boolean
  supports_reasoning?: boolean
  supports_pdf_input?: boolean
  supports_audio_input?: boolean
  /**
   * Per-model reasoning-effort capability flags. Exposed by LiteLLM's
   * `/v1/model/info` `model_info` block when the model accepts a
   * `reasoning_effort` parameter at all; used to build the OpenCode
   * `variants` map so the picker offers exactly the effort levels the
   * upstream model understands.
   */
  supports_low_reasoning_effort?: boolean
  supports_medium_reasoning_effort?: boolean
  supports_high_reasoning_effort?: boolean
  supports_max_reasoning_effort?: boolean
}

export interface LiteLLMModelsResponse {
  object: string
  data: LiteLLMModel[]
}

/**
 * The `model_info` block of a `/v1/model/info` entry. This endpoint
 * reliably carries `mode` (and token limits) even for database-defined
 * models, where `/v1/models` only returns the lean OpenAI schema.
 */
export interface LiteLLMModelInfo {
  id?: string
  db_model?: boolean
  /** Alias LiteLLM assigns to the model; mirrors the `/v1/models` id. */
  key?: string
  /** The upstream provider name reported by LiteLLM (e.g. "openai", "openrouter", "anthropic"). */
  litellm_provider?: string
  /** Custom grouping/category name configured in LiteLLM config.yaml model_info. */
  group?: string
  category?: string
  provider_name?: string
  provider?: string
  mode?: string
  max_tokens?: number
  max_input_tokens?: number
  max_output_tokens?: number
  supports_function_calling?: boolean
  supports_vision?: boolean
  supports_reasoning?: boolean
  supports_pdf_input?: boolean
  supports_audio_input?: boolean
  /** Per-model reasoning-effort capability flags - see {@link LiteLLMModel}. */
  supports_low_reasoning_effort?: boolean
  supports_medium_reasoning_effort?: boolean
  supports_high_reasoning_effort?: boolean
  supports_max_reasoning_effort?: boolean
}

/** A single entry returned by LiteLLM's `/v1/model/info` endpoint. */
export interface LiteLLMModelInfoEntry {
  model_name: string
  litellm_params?: Record<string, unknown>
  model_info?: LiteLLMModelInfo
}

export interface LiteLLMModelInfoResponse {
  data?: LiteLLMModelInfoEntry[]
}

export type ModelType = 'chat' | 'embedding' | 'image' | 'audio' | 'unknown'

/**
 * Which OpenAI-compatible HTTP surface a model should be invoked through.
 *
 * - `chat`      → `/v1/chat/completions` (most models)
 * - `responses` → `/v1/responses`        (gpt-5*, o-series with reasoning)
 */
export type Transport = 'chat' | 'responses'

/**
 * The discrete reasoning-effort levels OpenCode surfaces as model
 * `variants` (the picker's "thinking level" presets). Each level maps
 * to a `reasoning_effort` value sent upstream on the next request.
 */
export type ReasoningEffort = 'low' | 'medium' | 'high' | 'max'

/**
 * User-facing routing override. Defaults to `'auto'`.
 *
 * - `'auto'`      → use the heuristic + LiteLLM `mode` field
 * - `'chat'`      → force every discovered model into the chat-completions provider
 * - `'responses'` → force every discovered model into the responses provider
 */
export type TransportPolicy = 'auto' | Transport

export interface LiteLLMOptions {
  baseURL?: string
  apiKey?: string
  /**
   * Routing policy for discovered models. See {@link TransportPolicy}.
   * Defaults to `'auto'`.
   */
  transport?: TransportPolicy
  /**
   * Explicit allowlist of model ids that MUST be routed through the
   * OpenAI Responses API (`/v1/responses`). Takes priority over the
   * heuristic and over the `transport` policy.
   *
   * Match is exact against the LiteLLM model id (e.g. `"gpt-5-4-high"`).
   */
  responsesApiModels?: string[]
  /**
   * Explicit denylist of model ids that MUST be routed through chat
   * completions (`/v1/chat/completions`), even if the heuristic would
   * otherwise put them in the responses bucket. Takes priority over
   * the heuristic but is overridden by `responsesApiModels`.
   */
  chatApiModels?: string[]
  /**
   * Arbitrary HTTP headers to include in every request to the LiteLLM
   * proxy during model discovery (health check + `/v1/models`).
   *
   * Useful for proxies behind Cloudflare Access or other gateways that
   * require extra authentication headers beyond the standard
   * `Authorization: Bearer` token.
   *
   * Example (Cloudflare Access Service Token):
   * ```json
   * {
   *   "customHeaders": {
   *     "CF-Access-Client-Id": "{env:CF_ACCESS_CLIENT_ID}",
   *     "CF-Access-Client-Secret": "{env:CF_ACCESS_CLIENT_SECRET}"
   *   }
   * }
   * ```
   */
  customHeaders?: Record<string, string>
  /**
   * Reasoning-effort levels to expose as OpenCode model `variants` for
   * every model that supports reasoning.
   *
   * When unset, the plugin reads each model's
   * `supports_{low,medium,high,max}_reasoning_effort` flags from
   * `/v1/model/info` and offers exactly the levels the upstream model
   * declares - e.g. a model that only declares `high` gets a single
   * `high` variant. If the proxy reports no effort flags at all, it
   * falls back to `['low', 'medium', 'high']`.
   *
   * When set, the list is used verbatim for every reasoning model
   * (hand-curated entries in `models` are still preserved untouched),
   * which is useful when the proxy is older and does not publish the
   * per-model flags. Example: `["low", "medium", "high"]`.
   */
  reasoningEfforts?: ReasoningEffort[]
  /**
   * Field name OpenCode should use to round-trip reasoning text for
   * reasoning models. Follows opencode's standard `interleaved`
   * schema: `{ field }` where field is `"reasoning"`,
   * `"reasoning_content"` or `"reasoning_details"`.
   *
   * Defaults to `"reasoning_content"` (how LiteLLM surfaces reasoning
   * text for DeepSeek, Qwen, GLM, ... over the OpenAI-compatible API).
   * Set to `false` to disable interleaved entirely.
   */
  interleavedField?: string | false
  /**
   * Automatically split discovered models into separate categorized providers
   * in the OpenCode picker based on model_info metadata (group/category/provider),
   * upstream provider name, or model ID prefix.
   *
   * When true (default), separate provider blocks (e.g. `litellm-local`, `litellm-openrouter`)
   * are synthesized automatically at runtime.
   */
  autoCategories?: boolean
  /**
   * Alias for `autoCategories`.
   */
  autoCategorize?: boolean
  /**
   * Filter models by their explicit `group` or `category` metadata in `/v1/model/info`.
   */
  group?: string
  /**
   * Alias for `group`.
   */
  category?: string
  /**
   * Filter models to include in this provider by matching their model ID.
   * Accepts a regex pattern string (e.g. `"-local$"`, `"-antigravity$"`)
   * or a plain substring.
   * Alias: `include`.
   */
  filter?: string
  /**
   * Alias for `filter`.
   */
  include?: string
  /**
   * Filter models to exclude from this provider by matching their model ID.
   * Accepts a regex pattern string (e.g. `"-web$"`) or a plain substring.
   */
  exclude?: string
  /**
   * Filter models by the upstream `litellm_provider` reported in `/v1/model/info`
   * (e.g. `"openrouter"`, `"openai"`, `"anthropic"`).
   * Alias: `upstreamProvider`.
   */
  litellmProvider?: string | string[]
  /**
   * Alias for `litellmProvider`.
   */
  upstreamProvider?: string | string[]
}
