#!/usr/bin/env node
// CI gate: job data and photos do not go to an outside AI service (Claude, ChatGPT, Gemini and the like). It fails when a package, an address or a
// setting of such a service stands in any file of the repository.
//
//   node .github/scripts/no-outside-ai.mjs [folder]     folder: a git checkout, this one when left out
//
// It goes by the names below: a service that is not listed is not noticed, so add it here. AI that runs on the phone itself ("Write with AI",
// llama.rn) is not an outside service, and neither is downloading a model file.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Package names. One that ends in "/" or "-" stands for everything that starts with it.
const NPM = [
  '@anthropic-ai/', 'openai', '@openai/', '@azure/openai', '@azure/ai-', '@azure-rest/ai-', '@azure/cognitiveservices-', '@google/genai', '@google/generative-ai',
  '@google-cloud/vertexai', '@google-cloud/aiplatform', '@google-cloud/vision', '@aws-sdk/client-bedrock', '@aws-sdk/client-bedrock-', '@aws-sdk/client-rekognition',
  '@mistralai/', 'cohere-ai', 'groq-sdk', 'replicate', 'together-ai', '@openrouter/', '@huggingface/inference', 'ai', '@ai-sdk/', 'langchain', '@langchain/', 'llamaindex',
];
const PYTHON = [
  'anthropic', 'openai', 'azure-ai-', 'azure-cognitiveservices-', 'google-genai', 'google-generativeai', 'google-cloud-aiplatform', 'google-cloud-vision', 'vertexai',
  'mistralai', 'cohere', 'groq', 'replicate', 'together', 'litellm', 'langchain', 'langchain-', 'langgraph', 'llama-index', 'llama-index-',
];
const ADDRESSES = [
  'api.anthropic.com', 'api.openai.com', '.openai.azure.com', '.cognitiveservices.azure.com', '.services.ai.azure.com', '.inference.ai.azure.com', 'models.github.ai',
  'generativelanguage.googleapis.com', 'aiplatform.googleapis.com', 'vision.googleapis.com', 'bedrock-runtime', 'bedrock-agent-runtime', 'rekognition.', 'api.mistral.ai',
  'api.cohere.', 'api.groq.com', 'api.replicate.com', 'api.together.', 'openrouter.ai', 'api.deepseek.com', 'api.x.ai', 'api.perplexity.ai', 'api.fireworks.ai',
  'api.cerebras.ai', 'api.stability.ai', 'api.clarifai.com', '.roboflow.com', 'api-inference.huggingface.co', 'router.huggingface.co', '.endpoints.huggingface.cloud',
];
const SETTINGS = [
  /\b(?:ANTHROPIC|CLAUDE|OPENAI|AZURE_OPENAI|AZURE_AI|GEMINI|GOOGLE_GENERATIVE_AI|VERTEX(?:_?AI)?|BEDROCK|MISTRAL|COHERE|GROQ|REPLICATE|TOGETHER|OPENROUTER|DEEPSEEK|XAI|PERPLEXITY|FIREWORKS|ROBOFLOW)_[A-Z0-9_]*(?:KEY|TOKEN|URL|ENDPOINT|HOST)\b/g,
  /\b(?:AI|LLM|GPT)_(?:(?:SERVICE|SERVER|API|AGENT|GATEWAY|PROVIDER|BASE)_)*(?:KEY|TOKEN|URL|ENDPOINT|HOST)\b/g,
];

const listed = (name, list) => list.some((n) => name === n || (/[/-]$/.test(n) && name.startsWith(n)));
/** The npm package of an import: "openai/helpers/zod" is openai, "@ai-sdk/x/y" is @ai-sdk/x. */
const npmName = (spec) => spec.split('/').slice(0, spec.startsWith('@') ? 2 : 1).join('/');
/** Python writes one package in several ways: google.generativeai, google_generativeai, Google-GenerativeAI. */
const pyName = (name) => name.toLowerCase().replace(/[._]+/g, '-');
const pyListed = (name) => listed(pyName(name), PYTHON) || PYTHON.some((n) => pyName(name).startsWith(`${n}-`) && name.includes('.'));

const DEPENDENCIES = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'];
const PYTHON_PACKAGES = /(^|\/)(requirements[^/]*\.txt|constraints[^/]*\.txt|pyproject\.toml|Pipfile|environment\.ya?ml|setup\.(py|cfg)|Dockerfile[^/]*)$/i;
// Documents explain, they connect nothing; a lock file follows package.json; this check and its test are full of these names.
const NOT_LOOKED_AT = /\.md$|(^|\/)package-lock\.json$|^\.github\/scripts\/no-outside-ai(\.test)?\.mjs$/i;

/** What one file holds of an outside AI service: [{ file, line, what }]. */
export function findings(file, text) {
  if (NOT_LOOKED_AT.test(file)) return [];
  const found = [];
  const add = (line, what) => { if (!found.some((f) => f.line === line && f.what === what)) found.push({ file, line, what }); };
  const lines = text.split(/\r?\n/);

  if (/(^|\/)package\.json$/.test(file)) {
    const pkg = JSON.parse(text);
    for (const name of DEPENDENCIES.flatMap((k) => Object.keys(pkg[k] ?? {}))) {
      if (listed(name, NPM)) add(lines.findIndex((l) => l.includes(`"${name}"`)) + 1, `package ${name}`);
    }
  }
  lines.forEach((l, i) => {
    for (const [, spec] of l.matchAll(/(?:\bfrom|\bimport|\brequire\s*\(|\bimport\s*\()\s*['"`]([^'"`\s]+)['"`]/g)) if (listed(npmName(spec), NPM)) add(i + 1, `package ${npmName(spec)}`);
    if (/\.(py|ipynb)$/i.test(file)) {
      const [, from, names] = l.match(/^[\s"]*(?:from\s+([\w.]+)\s+)?import\s+([\w., (]+)/) ?? [];
      const all = names?.replace('(', '').split(',').map((n) => n.trim().split(/\s+/)[0]) ?? [];
      const hit = (from ? [from, ...all.map((n) => `${from}.${n}`)] : all).find(pyListed); // "from google import genai" is google.genai
      if (hit) add(i + 1, `package ${hit}`);
    }
    if (PYTHON_PACKAGES.test(file)) for (const n of l.replace(/(^|\s)#.*$/, '').split(/[\s"',;[\]()=<>~!]+/)) if (pyListed(n) || listed(n.replace(/(?<=.)@.*$/, ''), NPM)) add(i + 1, `package ${n}`);
    for (const a of ADDRESSES) if (l.toLowerCase().includes(a)) add(i + 1, `address ${a}`);
    for (const re of SETTINGS) for (const [name] of l.matchAll(re)) add(i + 1, `setting ${name}`);
  });
  return found;
}

/** Every file of the checkout, new ones that are not added to git yet included; ignored ones (node_modules, .env) are not. */
function files(root) {
  const names = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return [...new Set(names.split('\0').filter(Boolean))].flatMap((file) => {
    try {
      const bytes = readFileSync(path.join(root, file));
      return bytes.subarray(0, 8000).includes(0) ? [] : [[file, bytes.toString('utf8')]]; // pictures and other binary files hold no code
    } catch (e) {
      if (e.code === 'ENOENT' || e.code === 'EISDIR') return []; // deleted here but not in git yet; a folder that is a repository of its own
      throw e;
    }
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = process.argv[2] ?? fileURLToPath(new URL('../../', import.meta.url));
  const all = files(root);
  if (!all.length) { console.error(`no-outside-ai: no files found in ${root}`); process.exit(1); }
  const found = all.flatMap(([file, text]) => findings(file, text));
  for (const f of found) console.log(`::error file=${f.file},line=${f.line},title=Outside AI service::${f.what}`);
  if (found.length) {
    console.error(`\n${found.length} place${found.length === 1 ? '' : 's'} with a connection to an outside AI service:`);
    for (const f of found) console.error(`  ${f.file}:${f.line}  ${f.what}`);
    console.error('\nJob data and photos do not go to such a service. If this is a false alarm, correct the lists in .github/scripts/no-outside-ai.mjs.');
    process.exit(1);
  }
  console.log(`No connection to an outside AI service (${all.length} files looked at).`);
}
