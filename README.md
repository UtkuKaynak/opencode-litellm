<div align="center">

<img src="https://raw.githubusercontent.com/yuseferi/opencode-litellm/main/assets/logo.svg" alt="opencode-litellm logo" width="128" height="128" />

# opencode-litellm

LiteLLM provider for OpenCode with auto-detection and model discovery.

[![Works with OpenCode](https://img.shields.io/badge/works%20with-OpenCode-7C5CFF?style=flat-square)](https://opencode.ai)
[![Powered by LiteLLM](https://img.shields.io/badge/powered%20by-LiteLLM-22D3EE?style=flat-square)](https://github.com/BerriAI/litellm)
[![npm version](https://img.shields.io/npm/v/opencode-plugin-litellm.svg?style=flat-square&color=cb3837&logo=npm)](https://www.npmjs.com/package/opencode-plugin-litellm)
[![npm downloads](https://img.shields.io/npm/dm/opencode-plugin-litellm.svg?style=flat-square&color=cb3837)](https://www.npmjs.com/package/opencode-plugin-litellm)
[![CI](https://img.shields.io/github/actions/workflow/status/yuseferi/opencode-litellm/ci.yml?style=flat-square&label=CI&logo=github)](https://github.com/yuseferi/opencode-litellm/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg?style=flat-square)](./LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6?style=flat-square&logo=typescript&logoColor=white)](./tsconfig.json)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen?style=flat-square)](./CONTRIBUTING.md)

Auto-detect a running LiteLLM proxy, fetch all models from `/v1/models`, and register them in OpenCode.

[Quickstart](#quickstart) · [Configuration](#configuration) · [How it works](#how-it-works) · [FAQ](#faq) · [Contributing](./CONTRIBUTING.md)

</div>

> **npm package:** `opencode-plugin-litellm`
> **GitHub repo:** `yuseferi/opencode-litellm`

---

## About this fork

This fork of [`opencode-litellm`](https://github.com/yuseferi/opencode-litellm) adds:

- **Dynamic provider categorization.** Splits discovered models into separate categories in the OpenCode picker based on `model_info.group`, `litellm_provider`, or ID prefixes.
- **Reasoning-effort variants.** Maps `supports_*_reasoning_effort` flags from `/v1/model/info` to OpenCode thinking-effort presets.
- **Interleaved reasoning.** Adds `interleaved: { field: "reasoning_content" }` for reasoning models to stream thinking blocks inline.
- **Per-model Responses API routing.** Routes OpenAI reasoning models through `/v1/responses` (`@ai-sdk/openai`) so tool-calling works alongside reasoning effort, while standard models stay on `/v1/chat/completions`.
- **Discovery caching.** Caches `/v1/models` and `/v1/model/info` per base URL across OpenCode configuration hooks.

---

## Why this plugin?

Instead of maintaining a static `models` block in `opencode.json` for every model behind LiteLLM, this plugin queries the proxy at OpenCode startup and injects discovered models into configuration in memory. New models added to LiteLLM appear in OpenCode on restart without editing `opencode.json`.

## Quickstart

```bash
# 1. Install
npm install opencode-plugin-litellm
# or: bun add opencode-plugin-litellm
```

```jsonc
// 2. Add to opencode.json
{
  "$schema": "https://opencode.ai/config.json",
  "plugin": ["opencode-plugin-litellm@latest"],
  "provider": {
    "litellm": {
      "npm": "@ai-sdk/openai-compatible",
      "options": {
        "baseURL": "http://localhost:4000/v1"
      }
    }
  }
}
```

```bash
# 3. Start LiteLLM (if not already running)
litellm --config config.yaml --port 4000

# 4. Run OpenCode
opencode
```

## Features

| Feature | Description |
|---|---|
| Auto-detection | Probes `localhost:4000`, `:8000`, `:8080` if no base URL is configured. |
| Dynamic discovery | Queries `/v1/models` so the picker reflects live LiteLLM routes. |
| Name formatting | Formats `anthropic/claude-3-5-sonnet` into `Claude 3.5 Sonnet` in the picker. |
| Modality filtering | Reads `/v1/model/info` and hides embedding, image, audio, and rerank models from chat selection. |
| Responses API routing | Routes `gpt-5*` and `o1/o3/o4*` models through `/v1/responses` to support tool calling with reasoning effort. |
| Provider categorization | Dynamically creates separate picker sections from `model_info.group` or upstream provider metadata. |
| Auth support | Uses `LITELLM_API_KEY` / `LITELLM_MASTER_KEY` env vars or `options.apiKey`. |
| Custom headers | Supports `customHeaders` for reverse proxies and authentication gateways. |
| Non-destructive merge | Preserves hand-curated models in `opencode.json`. |
| Zero dependencies | Uses `@opencode-ai/plugin` and `@opencode-ai/sdk`. |

## Configuration

### Minimal configuration

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugin": ["opencode-plugin-litellm@latest"],
  "provider": {
    "litellm": {
      "npm": "@ai-sdk/openai-compatible",
      "options": {
        "baseURL": "http://localhost:4000/v1"
      }
    }
  }
}
```

### Custom URL and API key

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugin": ["opencode-plugin-litellm@latest"],
  "provider": {
    "litellm": {
      "npm": "@ai-sdk/openai-compatible",
      "name": "LiteLLM Gateway",
      "options": {
        "baseURL": "http://litellm.internal.example.com/v1",
        "apiKey": "{env:LITELLM_API_KEY}"
      }
    }
  }
}
```

### Provider categorization and filtering

By default, the plugin groups models in the picker using metadata from LiteLLM's `model_info` (`group`, `category`, or `provider_name`), the upstream provider name (`openrouter`, `anthropic`, `ollama`, `groq`, `bedrock`), or model ID prefixes.

#### Automatic categorization (default)

In LiteLLM `config.yaml`:

```yaml
model_list:
  - model_name: "qwen-32b-local"
    litellm_params:
      model: "openai/qwen-32b"
      api_base: "http://127.0.0.1:8000/v1"
    model_info:
      group: "Local Models"

  - model_name: "claude-3-7-sonnet-cloud"
    litellm_params:
      model: "anthropic/claude-3-7-sonnet-20250219"
      api_key: os.environ/ANTHROPIC_API_KEY
    model_info:
      group: "Anthropic Direct"
```

In `opencode.json`, keep a single provider block:

```jsonc
{
  "provider": {
    "litellm": {
      "options": {
        "baseURL": "http://localhost:4000/v1",
        "apiKey": "{env:LITELLM_API_KEY}"
      }
    }
  }
}
```

The picker will show separate categories (`Local Models · LiteLLM`, `Anthropic Direct · LiteLLM`).

#### Manual provider filtering

To define explicit provider blocks in `opencode.json`, configure `group`, `filter` (`include`), `exclude`, or `upstreamProvider`:

```jsonc
{
  "provider": {
    "local": {
      "npm": "@ai-sdk/openai-compatible",
      "name": "Local Inference",
      "options": {
        "baseURL": "http://localhost:4000/v1",
        "apiKey": "{env:LITELLM_API_KEY}",
        "litellm": true,
        "group": "Local Models"
      }
    },
    "openrouter": {
      "npm": "@ai-sdk/openai-compatible",
      "name": "OpenRouter",
      "options": {
        "baseURL": "http://localhost:4000/v1",
        "apiKey": "{env:LITELLM_API_KEY}",
        "litellm": true,
        "upstreamProvider": "openrouter"
      }
    }
  }
}
```

#### Disabling categorization

To keep all models in a single flat list under one provider:

```jsonc
{
  "provider": {
    "litellm": {
      "options": {
        "baseURL": "http://localhost:4000/v1",
        "autoCategories": false
      }
    }
  }
}
```

### Reasoning models (GPT-5, o1/o3/o4)

OpenAI reasoning models reject requests that combine `reasoning_effort` with function tools on `/v1/chat/completions`. They require `/v1/responses`.

The plugin detects reasoning models from the proxy `mode === 'responses'` field and model ID patterns (`gpt-5*`, `o1*`, `o3*`, `o4*`), then sets `provider.npm: "@ai-sdk/openai"` on those model entries.

To override routing manually:

```jsonc
{
  "provider": {
    "litellm": {
      "options": {
        "baseURL": "http://localhost:4000/v1",
        "transport": "auto",
        "responsesApiModels": ["custom-reasoning-model"],
        "chatApiModels": ["o1-mini-direct"]
      }
    }
  }
}
```

### Reasoning effort presets

The plugin reads `supports_{low,medium,high,max}_reasoning_effort` flags from `/v1/model/info` and creates OpenCode model variants.

To force specific variants for all reasoning models:

```jsonc
{
  "provider": {
    "litellm": {
      "options": {
        "reasoningEfforts": ["low", "medium", "high", "max"]
      }
    }
  }
}
```

Reasoning text defaults to `interleaved: { field: "reasoning_content" }`. To change the field or disable interleaved streaming:

```jsonc
{
  "provider": {
    "litellm": {
      "options": {
        "interleavedField": "reasoning_content"
      }
    }
  }
}
```

### Custom headers

For proxies behind Cloudflare Access or custom authentication gateways:

```jsonc
{
  "provider": {
    "litellm": {
      "options": {
        "baseURL": "https://litellm.internal.example.com/v1",
        "apiKey": "{env:LITELLM_API_KEY}",
        "customHeaders": {
          "CF-Access-Client-Id": "{env:CF_ACCESS_CLIENT_ID}",
          "CF-Access-Client-Secret": "{env:CF_ACCESS_CLIENT_SECRET}"
        }
      }
    }
  }
}
```

## How it works

```mermaid
sequenceDiagram
    participant OC as OpenCode
    participant Plugin as opencode-litellm
    participant LL as LiteLLM proxy

    OC->>Plugin: config(initial)
    alt provider.litellm configured
        Plugin->>LL: GET /v1/models @ baseURL
    else not configured
        Plugin->>LL: probe :4000, :8000, :8080
        LL-->>Plugin: 200 OK
        Plugin->>Plugin: auto-create provider entry
    end
    Plugin->>LL: GET /v1/models
    Plugin->>LL: GET /v1/model/info
    LL-->>Plugin: { data: [...models] } + metadata
    Plugin->>Plugin: filter non-chat models
    Plugin->>Plugin: format display names
    Plugin->>Plugin: assign transport (chat vs responses)
    Plugin->>Plugin: partition into categories (if enabled)
    Plugin->>OC: inject models into config.provider
    OC->>OC: populate model picker
```

1. OpenCode calls the plugin `config` hook at startup.
2. The plugin locates LiteLLM via `baseURL` or port probes (`4000`, `8000`, `8080`).
3. Fetches `/v1/models` and `/v1/model/info` with timeout guards.
4. Filters out embedding, image, audio, and rerank models.
5. Sets transport per model (`@ai-sdk/openai` for Responses API, `@ai-sdk/openai-compatible` for chat completions).
6. Dynamically synthesizes categorized sub-providers if `model_info.group` or upstream provider metadata is present.
7. Merges models into OpenCode configuration without overwriting user-curated entries.

## Requirements

- OpenCode >= 0.1.x
- LiteLLM proxy >= 1.40
- Node.js >= 20 or Bun >= 1.0

## FAQ

<details>
<summary><b>Why does a newly added model not show up?</b></summary>

OpenCode loads the model list once at startup. After updating LiteLLM configuration, restart LiteLLM and OpenCode.
</details>

<details>
<summary><b>Can I use a remote LiteLLM instance?</b></summary>

Yes. Set `provider.litellm.options.baseURL` to the remote URL and provide `apiKey` if required.
</details>

<details>
<summary><b>What happens if LiteLLM is down during startup?</b></summary>

The plugin logs a warning and exits cleanly without blocking OpenCode.
</details>

<details>
<summary><b>Are manually defined models overwritten?</b></summary>

No. Existing entries in `provider.<id>.models` are preserved.
</details>

<details>
<summary><b>Why is the package name opencode-plugin-litellm?</b></summary>

The unscoped `opencode-litellm` package name was taken on npm. The repository and exported symbol remain `opencode-litellm`.
</details>

## Development

```bash
git clone https://github.com/UtkuKaynak/opencode-litellm.git
cd opencode-litellm
npm install
npm test
npm run typecheck
```

```
src/
├── index.ts                 # Exports
├── types/index.ts           # Type definitions
├── utils/
│   ├── litellm-api.ts       # Health checks and discovery API client
│   └── format-model-name.ts # Name formatting and heuristics
└── plugin/
    ├── index.ts             # Config lifecycle hook and category synthesis
    └── build-model.ts       # Model entry and variant builder
```

## License

[MIT](./LICENSE)
