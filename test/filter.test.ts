import test from 'node:test'
import assert from 'node:assert/strict'
import { LiteLLMPlugin, resolveModelCategory } from '../src/plugin'
import type { Config } from '@opencode-ai/plugin'

const mockModels = {
  object: 'list',
  data: [
    { id: 'qwen3.6-35b-local', object: 'model' },
    { id: 'thinkingcap-qwen3.6-27b-local', object: 'model' },
    { id: 'gemini-3.7-flash-b1-antigravity', object: 'model' },
    { id: 'gemini-3.7-flash-b1-web', object: 'model' },
    { id: 'claude-3-7-sonnet-openrouter', object: 'model' },
    { id: 'deepseek-v4-flash-opencode-go', object: 'model' },
    { id: 'deepseek-v4-flash-commandcode', object: 'model' },
    { id: 'nomic-embed-text-v1.5-local', object: 'model', mode: 'embedding' },
  ],
}

const mockInfo = {
  data: [
    {
      model_name: 'qwen3.6-35b-local',
      model_info: { group: 'Local', litellm_provider: 'openai', mode: 'chat', max_input_tokens: 262144 },
    },
    {
      model_name: 'thinkingcap-qwen3.6-27b-local',
      model_info: { group: 'Local', litellm_provider: 'openai', mode: 'chat', max_input_tokens: 262144 },
    },
    {
      model_name: 'gemini-3.7-flash-b1-antigravity',
      model_info: { group: 'Google (Antigravity)', litellm_provider: 'openai', mode: 'chat', max_input_tokens: 1048576 },
    },
    {
      model_name: 'gemini-3.7-flash-b1-web',
      model_info: { group: 'Gemini Web', litellm_provider: 'openai', mode: 'chat', max_input_tokens: 1048576 },
    },
    {
      model_name: 'claude-3-7-sonnet-openrouter',
      model_info: { litellm_provider: 'openrouter', mode: 'chat', max_input_tokens: 200000 },
    },
    {
      model_name: 'deepseek-v4-flash-opencode-go',
      model_info: { group: 'OpenCode Go', litellm_provider: 'openai', mode: 'chat', max_input_tokens: 1000000 },
    },
    {
      model_name: 'deepseek-v4-flash-commandcode',
      model_info: { group: 'CommandCode', litellm_provider: 'openai', mode: 'chat', max_input_tokens: 1000000 },
    },
    {
      model_name: 'nomic-embed-text-v1.5-local',
      model_info: { group: 'Local', litellm_provider: 'openai', mode: 'embedding', max_input_tokens: 8192 },
    },
  ],
}

function setupMockFetch() {
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (url: string | URL | Request, _init?: RequestInit) => {
    const urlStr = url.toString()
    if (urlStr.endsWith('/health') || urlStr.endsWith('/health/liveliness')) {
      return new Response(JSON.stringify({ status: 'ok' }), { status: 200 })
    }
    if (urlStr.endsWith('/v1/models') || urlStr.endsWith('/models')) {
      return new Response(JSON.stringify(mockModels), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }
    if (urlStr.endsWith('/v1/model/info') || urlStr.endsWith('/model/info')) {
      return new Response(JSON.stringify(mockInfo), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }
    return new Response('Not found', { status: 404 })
  }
  return () => {
    globalThis.fetch = originalFetch
  }
}

test('LiteLLMPlugin dynamic auto-categorization driven by model_info metadata and litellm_provider', async () => {
  const restoreFetch = setupMockFetch()
  try {
    const plugin = await LiteLLMPlugin({} as any)

    const config: Config = {
      model: 'litellm/gemini-3.7-flash-b1-antigravity',
      provider: {
        litellm: {
          name: 'Gateway',
          options: {
            baseURL: 'http://127.0.0.1:4000/v1',
          },
        },
      },
    }

    if (plugin.config) {
      await plugin.config(config)
    }

    const providers = config.provider as Record<string, any>

    // Categories synthesized from group / litellm_provider
    assert.ok(providers['litellm-local'], 'litellm-local should be synthesized')
    assert.ok(providers['litellm-google-antigravity'], 'antigravity category should be synthesized')
    assert.ok(providers['litellm-openrouter'], 'litellm-openrouter should be synthesized from litellm_provider')
    assert.ok(providers['litellm-opencode-go'], 'litellm-opencode-go should be synthesized')
    assert.ok(providers['litellm-commandcode'], 'litellm-commandcode should be synthesized')

    // Local models check
    assert.deepEqual(
      Object.keys(providers['litellm-local'].models).sort(),
      ['qwen3.6-35b-local', 'thinkingcap-qwen3.6-27b-local'].sort(),
    )
    assert.equal(providers['litellm-local'].name, 'Local · Gateway')

    // OpenCode Go models check
    assert.deepEqual(
      Object.keys(providers['litellm-opencode-go'].models),
      ['deepseek-v4-flash-opencode-go'],
    )

    // OpenRouter (discovered from litellm_provider) check
    assert.equal(providers['litellm-openrouter'].name, 'Openrouter · Gateway')
    assert.deepEqual(
      Object.keys(providers['litellm-openrouter'].models),
      ['claude-3-7-sonnet-openrouter'],
    )

    // Default model pointer should be updated to match the synthesized category
    assert.equal(config.model, 'litellm-google-antigravity/gemini-3.7-flash-b1-antigravity')

    // Empty parent provider should be deleted
    assert.equal(providers['litellm'], undefined)
  } finally {
    restoreFetch()
  }
})

test('LiteLLMPlugin handles repeated config invocations without model cross-contamination', async () => {
  const restoreFetch = setupMockFetch()
  try {
    const plugin = await LiteLLMPlugin({} as any)

    const config: Config = {
      model: 'litellm/gemini-3.7-flash-b1-antigravity',
      provider: {
        litellm: {
          name: 'Gateway',
          options: {
            baseURL: 'http://127.0.0.1:4000/v1',
          },
        },
      },
    }

    // Pass 1
    if (plugin.config) {
      await plugin.config(config)
    }

    // Pass 2 (simulate OpenCode re-invoking config hook on same mutated config)
    if (plugin.config) {
      await plugin.config(config)
    }

    // Pass 3
    if (plugin.config) {
      await plugin.config(config)
    }

    const providers = config.provider as Record<string, any>

    // Verify OpenCode Go ONLY has its own model and not local / antigravity models
    assert.deepEqual(
      Object.keys(providers['litellm-opencode-go'].models),
      ['deepseek-v4-flash-opencode-go'],
    )

    // Verify Local ONLY has local models
    assert.deepEqual(
      Object.keys(providers['litellm-local'].models).sort(),
      ['qwen3.6-35b-local', 'thinkingcap-qwen3.6-27b-local'].sort(),
    )

    // Verify OpenRouter ONLY has openrouter model
    assert.deepEqual(
      Object.keys(providers['litellm-openrouter'].models),
      ['claude-3-7-sonnet-openrouter'],
    )
  } finally {
    restoreFetch()
  }
})

test('LiteLLMPlugin explicit filtering and disabling autoCategories', async () => {
  const restoreFetch = setupMockFetch()
  try {
    const plugin = await LiteLLMPlugin({} as any)

    const config: Config = {
      provider: {
        'litellm-flat': {
          name: 'Flat Provider',
          options: {
            baseURL: 'http://127.0.0.1:4000/v1',
            litellm: true,
            autoCategories: false,
          },
        },
        'litellm-filtered': {
          name: 'Filtered Provider',
          options: {
            baseURL: 'http://127.0.0.1:4000/v1',
            litellm: true,
            filter: '-local$',
          },
        },
      },
    }

    if (plugin.config) {
      await plugin.config(config)
    }

    const providers = config.provider as Record<string, any>

    // 1. Flat provider should contain all 7 chat models
    const flatModels = Object.keys(providers['litellm-flat'].models ?? {})
    assert.equal(flatModels.length, 7)

    // 2. Filtered provider should only contain -local chat models
    const filteredModels = Object.keys(providers['litellm-filtered'].models ?? {})
    assert.deepEqual(filteredModels.sort(), ['qwen3.6-35b-local', 'thinkingcap-qwen3.6-27b-local'].sort())
  } finally {
    restoreFetch()
  }
})
