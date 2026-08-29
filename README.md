<div align="center">

<img src="https://raw.githubusercontent.com/yuseferi/opencode-litellm/main/assets/logo.svg" alt="opencode-litellm logo" width="128" height="128" />

# opencode-litellm

**Drop-in [LiteLLM](https://github.com/BerriAI/litellm) provider for [OpenCode](https://opencode.ai) with zero configuration.**

[![Works with OpenCode](https://img.shields.io/badge/works%20with-OpenCode-7C5CFF?style=flat-square)](https://opencode.ai)
[![Powered by LiteLLM](https://img.shields.io/badge/powered%20by-LiteLLM-22D3EE?style=flat-square)](https://github.com/BerriAI/litellm)

[![npm version](https://img.shields.io/npm/v/opencode-plugin-litellm.svg?style=flat-square&color=cb3837&logo=npm)](https://www.npmjs.com/package/opencode-plugin-litellm)
[![npm downloads](https://img.shields.io/npm/dm/opencode-plugin-litellm.svg?style=flat-square&color=cb3837)](https://www.npmjs.com/package/opencode-plugin-litellm)
[![CI](https://img.shields.io/github/actions/workflow/status/yuseferi/opencode-litellm/ci.yml?style=flat-square&label=CI&logo=github)](https://github.com/yuseferi/opencode-litellm/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg?style=flat-square)](./LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6?style=flat-square&logo=typescript&logoColor=white)](./tsconfig.json)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen?style=flat-square)](./CONTRIBUTING.md)

Auto-detect a running LiteLLM proxy, pull every model from `/v1/models`, and register them in OpenCode.
**No model lists to hand-maintain. No restart loops. No surprises.**

[Quickstart](#-quickstart) · [Configuration](#%EF%B8%8F-configuration) · [How it works](#-how-it-works) · [FAQ](#-faq) · [Contributing](./CONTRIBUTING.md)

</div>

> **npm package:** `opencode-plugin-litellm` &nbsp;·&nbsp; **GitHub repo:** `yuseferi/opencode-litellm`
> The unscoped `opencode-litellm` npm name was already taken by another author.

---

## 📌 About this fork

This is a fork of the upstream
[`opencode-litellm`](https://github.com/yuseferi/opencode-litellm) project.
On top of upstream v0.7.0 it adds:

- **Reasoning-effort variants** — reasoning models get their `reasoning_effort`
  levels exposed as OpenCode model variants (the picker's thinking levels),
  auto-detected from LiteLLM's `/v1/model/info` flags or set explicitly via
  `reasoningEfforts`.
- **Interleaved reasoning** — reasoning models get an `interleaved: { field:
  "reasoning_content" }` entry by default, so the reasoning text streams
  inline (opencode's standard `interleaved` schema).
- **Per-model Responses-API routing** — instead of creating a second
  `litellm-responses` provider entry, each discovered reasoning model gets a
  per-model `provider.npm` override (`@ai-sdk/openai` → `/v1/responses`,
  `@ai-sdk/openai-compatible` otherwise), so `reasoning_effort` + tools work
  while keeping a single `litellm` provider in the picker. Detectable via the
  proxy's `mode === 'responses'` field, model id heuristics, or explicit
  `transport` / `responsesApiModels` / `chatApiModels` options.
- **Noisy-discovery fix** — upstream re-queried `/v1/models` on every
  config-hook invocation; here the discovered entries are cached per baseURL
  so repeated hooks merge from cache instead of hammering the proxy.
- **Provider categorization & filtering** — split a single LiteLLM gateway into
  multiple clean categories in the OpenCode picker (e.g. Local, OpenRouter, Google)
  using `filter`/`include`, `exclude`, and `upstreamProvider`/`litellmProvider`
  options on each provider block.

The changes here were written with heavy AI assistance and then reviewed,
tested, and validated by me (the maintainer of this fork) before publishing.
They are small and additive, but please review them yourself before trusting
them in anything important. Issues and PRs are welcome.

---

## ✨ Why this plugin?

Maintaining a `models` block in `opencode.json` for every model your LiteLLM proxy exposes is a chore — every new entry in your `model_list` means a config edit, a restart, and a context-switch.

`opencode-litellm` removes that loop entirely. It hooks into OpenCode's `config` lifecycle, queries your LiteLLM proxy at startup, and merges the discovered models into your config in memory. The result: every model in `litellm config.yaml` shows up in OpenCode's picker the moment you start it — automatically.

## 🚀 Quickstart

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
# 3. Start LiteLLM (if it isn't already)
litellm --config config.yaml --port 4000

# 4. Run OpenCode — every model in your LiteLLM model_list is now available.
opencode
```

## 🎯 Features

| | |
|---|---|
| 🔍 **Auto-detection** | Probes `localhost:4000`, `:8000`, `:8080` and adopts the first responsive proxy. |
| 📡 **Dynamic discovery** | Queries `/v1/models` so your OpenCode model picker always reflects your live `model_list`. |
| 🏷️ **Smart formatting** | Turns `anthropic/claude-3-5-sonnet` into `Claude 3 5 Sonnet` in the picker — handles versions, sizes, quantizations, and brand-cased names like `gpt-4o`. |
| 🧠 **Modality-aware** | Enriches `/v1/models` entries with `/v1/model/info` (`mode`, token limits, capability flags) and hides embedding / image / audio / rerank models from the picker. |
| 🧪 **Reasoning-aware routing** | Auto-routes `gpt-5*` / `o1`/`o3`/`o4*` models through the OpenAI Responses API (`/v1/responses`, via per-model `@ai-sdk/openai`) so tools + `reasoning_effort` actually work. Detection prefers the proxy-reported `mode === 'responses'`, then the model id. Override per model via `responsesApiModels` / `chatApiModels`. |
| 🔐 **Auth-aware** | Honours `LITELLM_API_KEY` / `LITELLM_MASTER_KEY` env vars or `provider.litellm.options.apiKey`. |
| 🌐 **Gateway-friendly** | Supports `customHeaders` for proxies behind Cloudflare Access or other API gateways requiring extra HTTP headers. |
| ⏱️ **Non-blocking startup** | Health checks fail fast (3 s); discovery fetches are capped at **15 s** for slow remote proxies. Repeat config-hook invocations merge from a per-baseURL cache instead of re-querying the proxy. |
| 🤝 **Non-destructive merge** | Only adds models you don't already have configured. Hand-curated entries are preserved verbatim. |
| 🪶 **Zero runtime deps** | Only depends on `@opencode-ai/plugin`. No build step, no bundler. |
| 🔒 **TypeScript strict** | Strict-mode compiled, fully typed public API. |

## ⚙️ Configuration

### Minimal config (recommended)

Point at your LiteLLM proxy — the plugin discovers all models automatically:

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

### Explicit provider (custom URL or auth)

You **do not need to list any models** — the plugin still discovers them from `/v1/models` automatically. Use this form only when you need to point at a non-default URL or pass an API key:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugin": ["opencode-plugin-litellm@latest"],
  "provider": {
    "litellm": {
      "npm": "@ai-sdk/openai-compatible",
      "name": "LiteLLM (proxy)",
      "options": {
        "baseURL": "http://litellm.internal.example.com/v1",
        "apiKey": "{env:LITELLM_API_KEY}"
      }
    }
  }
}
```

That's the whole config — every model in your LiteLLM `model_list` will appear in the picker.

### Example: governed upstream route with Tuning Engines

If your team routes model traffic through Tuning Engines for policy, traces,
approvals, and usage visibility, add it as an OpenAI-compatible upstream in
your LiteLLM config. The plugin will discover the alias from LiteLLM just like
any other `model_list` entry:

```yaml
model_list:
  - model_name: te-gpt-5.4-mini
    litellm_params:
      model: openai/gpt-5.4-mini
      api_key: os.environ/TUNING_ENGINES_API_KEY
      api_base: https://api.tuningengines.com/v1
```

Then expose the key to LiteLLM and keep your OpenCode config pointed at the
same LiteLLM proxy:

```bash
export TUNING_ENGINES_API_KEY=sk-te-...
litellm --config config.yaml --port 4000
opencode
```

OpenCode and this plugin still own model discovery and picker wiring. Tuning
Engines sits on the upstream model route as the governed control plane.

### Overriding or curating individual models (optional)

If you want to rename a model in the picker or otherwise hand-curate metadata, add it under `models`. The plugin **preserves your entries verbatim** and only injects discovered models whose key isn't already defined:

```jsonc
{
  "provider": {
    "litellm": {
      "options": {
        "baseURL": "http://litellm.internal.example.com/v1",
        "apiKey": "{env:LITELLM_API_KEY}"
      },
      "models": {
        "openai/gpt-4o": {
          "name": "GPT-4o (curated)",
          "organizationOwner": "openai"
        }
      }
    }
  }
}
```

Here, `openai/gpt-4o` keeps your custom name; every other model from the proxy is still discovered and added automatically.

### Reasoning models (gpt-5, o1/o3/o4)

OpenAI's reasoning-tier models reject requests that combine `reasoning_effort`
with function tools when sent to `/v1/chat/completions`. The OpenAI Responses
API (`/v1/responses`) has no such restriction. OpenCode routes a model to
`/v1/responses` based on the AI-SDK it uses for that model:
`@ai-sdk/openai-compatible` → chat completions, `@ai-sdk/openai` → responses.

The plugin detects reasoning-tier models from the proxy's
`mode === 'responses'` field (authoritative) and from the model id
(`gpt-5*`, `o1*`, `o3*`, `o4*`) as a fallback, then emits a **per-model
`provider.npm: "@ai-sdk/openai"` override** on the discovered entry. That
keeps a single `litellm` provider in the picker — no sibling provider, no
duplication — while the responses models still speak `/v1/responses`.

You don't need to do anything for the default behaviour. To override the
routing per model:

```jsonc
{
  "provider": {
    "litellm": {
      "options": {
        "baseURL": "http://localhost:4000/v1",

        // "auto" (default) | "chat" | "responses"
        "transport": "auto",

        // Force these into /v1/responses (highest precedence)
        "responsesApiModels": ["gpt-5-4-high", "my-custom-reasoning-model"],

        // Force these into /v1/chat/completions
        "chatApiModels": ["o1-mini-cheap"]
      }
    }
  }
}
```

Models curated by hand under the provider's `models` block are preserved
verbatim; a discovered model is never overwritten.

> **Note**: this requires LiteLLM ≥ 1.40 (which proxies `/v1/responses`)
> and an `@ai-sdk/openai` version that supports the Responses API. Older
> AI SDKs may silently fall back to chat-completions, in which case set
> `responsesApiModels` to an empty list and fix the upstream LiteLLM
> config instead (e.g. `use_responses_api: true` per model).


### Reasoning effort presets (`variants`)

Reasoning models often accept a discrete `reasoning_effort` level. The
plugin exposes these as OpenCode model `variants` - the picker's "thinking
level" presets - so you can flip a reasoning model between effort levels
without editing config.

By default the plugin reads each model's
`supports_{low,medium,high,max}_reasoning_effort` flags from
`/v1/model/info` and offers exactly the levels the upstream model
declares. A model that only declares `high` gets a single `high` variant;
one that declares all four gets the full set. If the proxy reports no
effort flags at all, the plugin falls back to `["low", "medium", "high"]`.

```jsonc
{
  "provider": {
    "litellm": {
      "options": {
        // Optional: force these variants on every reasoning model,
        // instead of auto-detecting from /v1/model/info flags.
        "reasoningEfforts": ["low", "medium", "high", "max"]
      }
    }
  }
}
```

For models whose reasoning text streams through a dedicated field, the
plugin emits `interleaved: { field: "reasoning_content" }` on every
reasoning model by default, so the reasoning is streamed inline. This
follows OpenCode's standard `interleaved` schema (`{ field }`).

If your models emit reasoning under a different field, set
`interleavedField`; set it to `false` to disable interleaved entirely:

```jsonc
{
  "provider": {
    "litellm": {
      "options": {
        // Optional: override the field, or disable with false.
        "interleavedField": "reasoning_content"
      }
    }
  }
}
```

Both options are additive and never touch hand-curated entries in your
`models` block.

### Authentication

If your LiteLLM proxy requires a master key, expose it via either approach:

| Method | Example |
|---|---|
| Env var | `export LITELLM_API_KEY=sk-...` |
| Env var (alias) | `export LITELLM_MASTER_KEY=sk-...` |
| Config | `"options": { "apiKey": "{env:LITELLM_API_KEY}" }` |

The env var path lets you commit `opencode.json` without leaking secrets.

### Provider Categorization & Filtering

By default, the plugin **dynamically auto-categorizes** models into clean groups in the OpenCode picker. It uses metadata from LiteLLM's `model_info` (`group`, `category`, or `provider_name`), LiteLLM's upstream provider name (`openrouter`, `anthropic`, `ollama`, `groq`, `bedrock`), or model ID namespace prefixes.

#### Dynamic Auto-Categorization (Default)

In your `litellm` `config.yaml`, declare `group` in `model_info`:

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
      api_key: "os.environ/ANTHROPIC_API_KEY"
    model_info:
      group: "Anthropic Direct"
```

In your `opencode.json`, you only need a single provider block:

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

OpenCode will automatically display separated categories in its picker (e.g. `Local Models · LiteLLM`, `Anthropic Direct · LiteLLM`, `OpenRouter · LiteLLM`).

#### Manual / Filtered Categories (Optional)

If you prefer to define explicit provider categories manually in `opencode.json`, you can use `group`, `filter` / `include`, `exclude`, or `upstreamProvider`:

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
      "name": "OpenRouter Cloud",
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

#### Disabling Auto-Categorization

To keep all discovered models in a single flat list under the parent provider, set `"autoCategories": false`:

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

### Custom headers (Cloudflare Access, API gateways)

If your LiteLLM proxy is behind Cloudflare Access or another gateway that requires extra HTTP headers, use the `customHeaders` option:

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

These headers are included in every request the plugin makes during model discovery (health check and `/v1/models`). To obtain a Cloudflare Access Service Token, follow the [Cloudflare docs](https://developers.cloudflare.com/cloudflare-one/identity/service-tokens/).

## 🔧 How it works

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
        LL-->>Plugin: 200 OK on one
        Plugin->>Plugin: auto-create provider entry
    end
    Plugin->>LL: GET /v1/models (with auth if set)
    Plugin->>LL: GET /v1/model/info (best-effort, for `mode` + limits)
    LL-->>Plugin: { data: [...models] } + per-model info
    Plugin->>Plugin: enrich models, hide non-chat (embedding/image/audio/rerank)
    Plugin->>Plugin: format names, infer modalities, extract owner
    Plugin->>Plugin: pick transport per model (proxy mode then id heuristic)
    Plugin->>OC: merge chat models into provider.litellm
    Plugin->>OC: merge responses models with per-model npm @ai-sdk/openai
    OC->>OC: render model picker with all eligible discovered chat models
```

1. On OpenCode startup the `config` lifecycle hook fires.
2. If `provider.litellm` exists, its `baseURL` is used. Otherwise common ports are probed.
3. A health check (`GET /v1/models`) verifies the proxy is reachable and authorized.
4. Models from the response are enriched with `/v1/model/info` metadata (`mode`, token limits, capability flags — `/v1/models` omits these for database-defined models) and converted into OpenCode model entries keyed by `id`, with formatted `name` and inferred `modalities`. Non-chat models (embedding / image / audio / rerank / moderation) are excluded from the picker — only when the proxy reports no `mode` at all do we assume a model is chat.
5. Each model's transport is decided: `mode === 'responses'` or an id matching `gpt-5*` / `o1|o3|o4*` (or anything explicitly in `responsesApiModels`) routes through `/v1/responses`. Per-model overrides via `responsesApiModels` / `chatApiModels` and the `transport` policy win. Responses models get a per-model `provider.npm: "@ai-sdk/openai"` override so they stay in the same provider but speak `/v1/responses`.
6. Discovered models are merged on top of any user-defined ones — never overwriting them.
7. The whole flow is wrapped in a `Promise.race` against a 20 s timeout that **aborts** the in-flight fetches, so a slow proxy never blocks boot.

## 📋 Requirements

- [OpenCode](https://opencode.ai) ≥ 0.1.x with plugin support (`@opencode-ai/plugin ^1.0.166`)
- A running [LiteLLM](https://github.com/BerriAI/litellm) proxy:
  ```bash
  pip install 'litellm[proxy]'
  litellm --config config.yaml --port 4000
  ```
- Node.js ≥ 20 (or Bun ≥ 1.0)

## 📦 Compatibility matrix

| LiteLLM version | OpenCode version | Status |
|---|---|---|
| ≥ 1.40 | ≥ 0.1.x | ✅ Tested |
| 1.30 – 1.39 | ≥ 0.1.x | ⚠️ Should work (older `/v1/models` schema) |
| < 1.30 | any | ❌ Unsupported |

## ❓ FAQ

<details>
<summary><b>Why doesn't a model appear in OpenCode after I add it to LiteLLM?</b></summary>

OpenCode reads the plugin output once at startup. After updating `litellm config.yaml`, restart **both** LiteLLM and OpenCode to refresh the model list.
</details>

<details>
<summary><b>Can I use this with a remote LiteLLM proxy?</b></summary>

Yes. Set `provider.litellm.options.baseURL` to your remote URL and (optionally) `apiKey`. Auto-detection only probes `localhost`, but explicit configuration works against any URL.
</details>

<details>
<summary><b>What happens if LiteLLM is offline at startup?</b></summary>

The plugin logs a warning and is a no-op. OpenCode starts normally; you just won't see LiteLLM-discovered models until you restart with the proxy up.
</details>

<details>
<summary><b>Will my hand-curated model entries be overwritten?</b></summary>

No. The merge is additive: anything you've already defined under `provider.litellm.models` is preserved exactly as-is. Discovered models are only added if their key isn't already present.
</details>

<details>
<summary><b>Why is the npm name <code>opencode-plugin-litellm</code> and not <code>opencode-litellm</code>?</b></summary>

The unscoped `opencode-litellm` was already published by another author when this project was started. The GitHub repo and exported plugin symbol still use the cleaner `opencode-litellm` name.
</details>

<details>
<summary><b>Does this work with Ollama through LiteLLM?</b></summary>

Yes — anything in your LiteLLM `model_list` shows up, including Ollama, Bedrock, Azure, OpenAI, Anthropic, Google, etc. That's the whole point of LiteLLM.
</details>

<details>
<summary><b>My LiteLLM proxy is behind Cloudflare Access — how do I authenticate?</b></summary>

Cloudflare Access intercepts requests before they reach LiteLLM, so a plain `Authorization: Bearer` header isn't enough. Create a [Cloudflare Access Service Token](https://developers.cloudflare.com/cloudflare-one/identity/service-tokens/) and pass the credentials via `customHeaders`:

```jsonc
{
  "provider": {
    "litellm": {
      "options": {
        "baseURL": "https://litellm.your-company.com/v1",
        "customHeaders": {
          "CF-Access-Client-Id": "{env:CF_ACCESS_CLIENT_ID}",
          "CF-Access-Client-Secret": "{env:CF_ACCESS_CLIENT_SECRET}"
        }
      }
    }
  }
}
```

The `customHeaders` map works for any gateway that requires extra HTTP headers — not just Cloudflare.
</details>

<details>
<summary><b>I get <code>Function tools with reasoning_effort are not supported … in /v1/chat/completions</code> — what do I do?</b></summary>

This error comes from OpenAI: their reasoning-tier models (gpt-5, o1, o3, o4) refuse function-tool calls on `/v1/chat/completions` when `reasoning_effort` is set. They require `/v1/responses` instead.

`opencode-litellm` automatically routes those models through `/v1/responses` via a per-model `@ai-sdk/openai` override. If your model id doesn't match the heuristic (e.g. you renamed it in LiteLLM), add it explicitly:

```jsonc
"provider": {
  "litellm": {
    "options": {
      "responsesApiModels": ["my-renamed-gpt-5-high"]
    }
  }
}
```

The model keeps its id in the single provider's picker; its entry carries a per-model `provider.npm: "@ai-sdk/openai"` override so requests go to `/v1/responses` and tool-calling works.
</details>

<details>
<summary><b>Why do some models appear in the picker and everything routes to the same provider?</b></summary>

Everything lives under the single `litellm` provider, but models that must use
the Responses API (`gpt-5*`, `o1`/`o3`/`o4*`, or anything LiteLLM reports with
`mode: responses`) get a per-model `@ai-sdk/openai` SDK override, so their
requests go to `/v1/responses` while all other models hit
`/v1/chat/completions`. No second provider is created — the transport split is
per-model, not per-provider.

To send every model through chat completions for testing, set
`"transport": "chat"` in `provider.litellm.options` (you'll lose tool-calling
on reasoning models in exchange).
</details>

## 🛠️ Development

```bash
git clone https://github.com/yuseferi/opencode-litellm.git
cd opencode-litellm
npm install
npm run typecheck
```

The project is intentionally tiny:

```
src/
├── index.ts                    # Public exports
├── types/index.ts              # LiteLLM API types
├── utils/
│   ├── litellm-api.ts          # health check, discovery (/v1/models + /v1/model/info), auto-detect
│   └── format-model-name.ts    # name formatting, categorization, transport heuristic
└── plugin/
    ├── index.ts                # LiteLLMPlugin (config hook: discovery, enrichment, merge)
    └── build-model.ts          # canonical LiteLLMModel → ModelV2 → config-entry builder + transport pick
```

See [`CONTRIBUTING.md`](./CONTRIBUTING.md) for the full contributor workflow.

## 🗺️ Roadmap

- [ ] Optional cost/latency overlay using LiteLLM's `/spend` and `/health` endpoints
- [ ] In-memory cache with TTL to avoid re-querying on rapid restarts
- [ ] Model categorization based on `litellm.proxy.config.model_list[].model_info`
- [ ] Tests with [vitest](https://vitest.dev/)
- [ ] `chat.params` hook for injecting LiteLLM routing tags / fallbacks

Have an idea? [Open an issue](https://github.com/yuseferi/opencode-litellm/issues/new).

## 🙏 Acknowledgements

Inspired by [`opencode-lmstudio`](https://github.com/agustif/opencode-lmstudio) by [@agustif](https://github.com/agustif) — the architectural blueprint for OpenCode model-discovery plugins.

Built on top of [LiteLLM](https://github.com/BerriAI/litellm) by the [BerriAI](https://github.com/BerriAI) team and [OpenCode](https://opencode.ai) by the OpenCode contributors.

## 📄 License

[MIT](./LICENSE) © [Yusef Mohamadi](https://github.com/yuseferi)

---

<div align="center">

If this project saved you time, consider giving it a ⭐ on [GitHub](https://github.com/yuseferi/opencode-litellm).

</div>
