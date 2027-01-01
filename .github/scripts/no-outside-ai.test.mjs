// node --test .github/scripts/no-outside-ai.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { findings } from './no-outside-ai.mjs';

const what = ([file, text]) => findings(file, text).map((f) => `${f.line} ${f.what}`);

test('a package, an address or a setting of an outside AI service is found, with its line', () => {
  for (const [file, text, ...expected] of [
    ['a/package.json', '{\n  "dependencies": {\n    "express": "^4.0.0",\n    "@anthropic-ai/sdk": "^1.0.0"\n  }\n}', '4 package @anthropic-ai/sdk'],
    ['a/package.json', '{\n  "devDependencies": { "ai": "^5.0.0" }\n}', '2 package ai'],
    ['a/src/x.ts', "import { z } from 'zod';\nimport OpenAI from 'openai';", '2 package openai'],
    ['a/src/x.ts', "import { zodResponseFormat } from 'openai/helpers/zod';", '1 package openai'],
    ['a/src/x.ts', "const { GoogleGenAI } = await import('@google/genai');", '1 package @google/genai'],
    ['a/src/x.js', 'const { ChatAnthropic } = require("@langchain/anthropic");', '1 package @langchain/anthropic'],
    ['a/app/llm.py', 'import os, anthropic', '1 package anthropic'],
    ['a/app/llm.py', '    from google.generativeai import GenerativeModel', '1 package google.generativeai'],
    ['a/app/llm.py', 'from google import genai', '1 package google.genai'],
    ['a/app/llm.py', 'from google.cloud import (storage, vision)', '1 package google.cloud.vision'],
    ['a/app/llm.py', 'from openai.types import Model', '1 package openai.types'],
    ['a/app/llm.py', 'from langchain_openai import ChatOpenAI', '1 package langchain_openai'],
    ['a/requirements.txt', 'fastapi==0.1\nlanggraph>=1.0', '2 package langgraph'],
    ['a/requirements-dev.txt', 'openai[datalib]', '1 package openai'],
    ['a/pyproject.toml', 'dependencies = ["fastapi", "google-generativeai>=0.8"]', '1 package google-generativeai'],
    ['a/Dockerfile', 'RUN pip install --no-cache-dir litellm && npm i -g openai@5', '1 package litellm', '1 package openai@5'],
    ['a/src/x.ts', "await fetch('https://api.anthropic.com/v1/messages', { method: 'POST' });", '1 address api.anthropic.com'],
    ['a/src/x.ts', 'const url = `https://${name}.openai.azure.com/openai/deployments`;', '1 address .openai.azure.com'],
    ['a/src/x.ts', 'const host = `bedrock-runtime.${region}.amazonaws.com`;', '1 address bedrock-runtime'],
    ['a/src/env.ts', "  AI_SERVICE_URL: z.string().default(''),", '1 setting AI_SERVICE_URL'],
    ['a/render.yaml', '      - key: OPENAI_API_KEY', '1 setting OPENAI_API_KEY'],
    ['a/.env.example', 'AZURE_OPENAI_ENDPOINT=\nLLM_API_KEY=', '1 setting AZURE_OPENAI_ENDPOINT', '2 setting LLM_API_KEY'],
  ]) assert.deepEqual(what([file, text]), expected, `${file}: ${text}`);
});

test('what stays on the phone, documents and ordinary words are no false alarm', () => {
  for (const file of [
    ['a/package.json', '{ "dependencies": { "llama.rn": "^0.10.0" }, "scripts": { "ai": "node x.js" } }'],
    ['a/src/localModel.ts', "import { initLlama } from 'llama.rn';\nconst MODEL_URL = 'https://huggingface.co/Qwen/Qwen2.5/resolve/main/model.gguf';"],
    ['a/src/x.ts', "import { ai } from './aiComment';\nimport x from '@/services/ai';\nconst tab = 'ai'; // the two open together, from 'left'"],
    ['a/app/train.py', 'import torch\nfrom huggingface_hub import hf_hub_download\nfrom google.cloud import storage\nfrom app.openai_free import x'],
    ['a/Dockerfile', 'FROM node:22 # the apps are built together\nRUN npm ci'],
    ['.gitignore', '.claude/\n.gemini/\nCLAUDE.md'],
    ['a/README.md', 'This used to need ANTHROPIC_API_KEY and called api.anthropic.com.'],
  ]) assert.deepEqual(what(file), [], file[0]);
});
