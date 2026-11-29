/**
 * Dedicated pure-ESM Node.js worker for node-llama-cpp local GPU inference.
 * Running node-llama-cpp in its own child process ensures:
 *  1. The Express API event loop NEVER blocks (e.g. /api/health always responds in <2ms).
 *  2. Zero tsx ESM/CJS transform conflicts with node-llama-cpp top-level await.
 *  3. Clean GPU context lifecycle and automatic recovery on crash/restart.
 */

import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { getLlama, LlamaChatSession } from 'node-llama-cpp';

let llamaInstance = null;
let loadedModel = null;
let loadedContext = null;
let loadedModelPath = null;
let gpuDevice = '';

function send(obj) {
  process.stdout.write(`${JSON.stringify(obj)}\n`);
}

async function ensureModel(modelPath) {
  if (llamaInstance && loadedModel && loadedContext && loadedModelPath === modelPath) {
    return { llama: llamaInstance, model: loadedModel, context: loadedContext };
  }
  if (!fs.existsSync(modelPath)) {
    throw new Error(`Model file not found: ${modelPath}`);
  }
  if (loadedContext) {
    await loadedContext.dispose?.().catch(() => {});
    loadedContext = null;
  }
  if (loadedModel) {
    await loadedModel.dispose?.().catch(() => {});
    loadedModel = null;
  }
  loadedModelPath = '';

  const t0 = Date.now();
  const label = path.basename(modelPath).replace(/\.gguf$/i, '');
  process.stderr.write(`[Local LLM Worker] Loading ${label}...\n`);

  const llama = llamaInstance || (await getLlama());
  const devices = await llama.getGpuDeviceNames().catch(() => []);
  gpuDevice = devices[0] || (llama.gpu ? String(llama.gpu) : 'CPU');
  const model = await llama.loadModel({ modelPath, gpuLayers: 'max' });
  let context;
  try {
    context = await model.createContext({ contextSize: 4096, flashAttention: false });
  } catch (err) {
    await model.dispose?.().catch(() => {});
    throw err;
  }

  llamaInstance = llama;
  loadedModel = model;
  loadedContext = context;
  loadedModelPath = modelPath;

  process.stderr.write(
    `[Local LLM Worker] Ready in ${((Date.now() - t0) / 1000).toFixed(2)}s (backend=${llama.gpu || 'cpu'}, device=${gpuDevice})\n`,
  );
  return { llama, model, context };
}

async function handleRequest(req) {
  const { id, cmd } = req;
  try {
    if (cmd === 'ping') {
      send({ id, ok: true, ready: Boolean(loadedContext), gpuDevice });
      return;
    }

    if (cmd === 'warmup') {
      await ensureModel(req.modelPath);
      send({ id, ok: true, ready: true, gpuDevice });
      return;
    }

    if (cmd === 'prompt_json') {
      const t0 = Date.now();
      const { llama, context } = await ensureModel(req.modelPath);
      const grammar = await llama.createGrammarForJsonSchema(req.schema);
      const sequence = context.getSequence();
      const controller = new AbortController();
      let abortedReason = '';
      const timer = setTimeout(() => {
        abortedReason = `timeout after ${req.timeoutMs || 120_000}ms`;
        controller.abort();
      }, req.timeoutMs || 120_000);
      let streamedChars = 0;
      const probeAfterMs = typeof req.probeAfterMs === 'number' ? req.probeAfterMs : 0;
      const minCharsAtProbe = typeof req.minCharsAtProbe === 'number' ? req.minCharsAtProbe : 0;
      const probeTimer =
        probeAfterMs > 0 && minCharsAtProbe > 0
          ? setTimeout(() => {
              if (streamedChars < minCharsAtProbe) {
                abortedReason = `GPU throughput too low (${streamedChars} chars in ${(probeAfterMs / 1000).toFixed(0)}s)`;
                controller.abort();
              }
            }, probeAfterMs)
          : null;
      try {
        const session = new LlamaChatSession({
          contextSequence: sequence,
          systemPrompt: req.systemPrompt,
        });
        const raw = await session.prompt(req.userPrompt, {
          grammar,
          maxTokens: req.maxTokens || 512,
          temperature: typeof req.temperature === 'number' ? req.temperature : 0.2,
          signal: controller.signal,
          onTextChunk: (chunk) => {
            streamedChars += chunk.length;
          },
        });
        const sec = (Date.now() - t0) / 1000;
        process.stderr.write(
          `[Local LLM Worker] prompt_json done in ${sec.toFixed(2)}s (${raw.length} chars, ${(raw.length / Math.max(0.1, sec)).toFixed(1)} ch/s, maxTokens=${req.maxTokens || 512})\n`,
        );
        send({ id, ok: true, raw, gpuDevice });
      } catch (err) {
        if (abortedReason) {
          throw new Error(abortedReason);
        }
        throw err;
      } finally {
        clearTimeout(timer);
        if (probeTimer) clearTimeout(probeTimer);
        sequence.dispose();
      }
      return;
    }

    send({ id, ok: false, error: `Unknown command: ${cmd}` });
  } catch (err) {
    send({
      id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

// Serialize stdin commands cleanly one by one
let queue = Promise.resolve();
const rl = readline.createInterface({ input: process.stdin });

rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let req;
  try {
    req = JSON.parse(trimmed);
  } catch {
    return;
  }
  queue = queue.then(() => handleRequest(req)).catch(() => undefined);
});

send({ event: 'ready' });
