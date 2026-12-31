import assert from "node:assert/strict";
import { test } from "node:test";
import {
  chooseBestUnslothModel,
  chooseFallbackModel,
  parameterBillions,
  parseLiveArgs,
  readPrompt,
} from "../test/live/live-model.mjs";

test("parameterBillions parses dense, MoE and trillion-scale names without version noise", () => {
  assert.equal(parameterBillions("unsloth/unsloth/Ornith-1.5-122B-GGUF"), 122);
  assert.equal(parameterBillions("unsloth/unsloth/NVIDIA-Nemotron-3.5-Lightning-30B-A3B-GGUF"), 30);
  assert.equal(parameterBillions("unsloth/unsloth/gemma-4-26B-A4B-it-GGUF"), 26);
  assert.equal(parameterBillions("unsloth/unsloth/Llama-3.2-3B-Instruct-GGUF"), 3);
  assert.equal(parameterBillions("unsloth/Mixtral-8x22B-Instruct"), 176);
  assert.equal(parameterBillions("unsloth/DeepSeek-1.5T-Chat"), 1500);
  assert.equal(parameterBillions("unsloth/plain-chat"), 0);
});

test("chooseBestUnslothModel prefers a loaded model, then larger parameter count", () => {
  assert.equal(
    chooseBestUnslothModel({
      "unsloth/unsloth/Llama-3.2-3B-Instruct-GGUF": null,
      "unsloth/unsloth/NVIDIA-Nemotron-3.5-Lightning-30B-A3B-GGUF": null,
      "unsloth/unsloth/gemma-4-26B-A4B-it-GGUF": null,
      "unsloth/unsloth/Ornith-1.5-122B-GGUF": 262144,
    }),
    "unsloth/unsloth/Ornith-1.5-122B-GGUF",
  );

  // When a smaller model is currently loaded, pick it over unloaded ones.
  assert.equal(
    chooseBestUnslothModel({
      "unsloth/unsloth/Ornith-1.5-122B-GGUF": null,
      "unsloth/unsloth/gemma-4-26B-A4B-it-GGUF": 131072,
    }),
    "unsloth/unsloth/gemma-4-26B-A4B-it-GGUF",
  );

  // When no context is reported, pick the largest chat model and skip embeddings.
  assert.equal(
    chooseBestUnslothModel({
      "unsloth/unsloth/bge-large-embed-GGUF": 8192,
      "unsloth/unsloth/Llama-3.2-3B-Instruct-GGUF": null,
      "unsloth/unsloth/NVIDIA-Nemotron-3.5-Lightning-30B-A3B-GGUF": null,
      "unsloth/unsloth/gemma-4-26B-A4B-it-GGUF": null,
    }),
    "unsloth/unsloth/NVIDIA-Nemotron-3.5-Lightning-30B-A3B-GGUF",
  );

  // When multiple loaded models share size, prefer larger context, then instruct/chat.
  assert.equal(
    chooseBestUnslothModel({
      "unsloth/demo-8B-base": 32768,
      "unsloth/demo-8B-Instruct": 32768,
    }),
    "unsloth/demo-8B-Instruct",
  );

  assert.equal(chooseBestUnslothModel(null), null);
  assert.equal(chooseBestUnslothModel({}), null);
});

test("chooseFallbackModel picks cheapseek/cheapseek over echo", () => {
  assert.equal(
    chooseFallbackModel({
      "cheapseek/cheapseek-echo": null,
      "cheapseek/cheapseek": null,
    }),
    "cheapseek/cheapseek",
  );
  assert.equal(chooseFallbackModel(null), null);
});

test("parseLiveArgs accepts auto-discovery or explicit selectors and blocks CI", () => {
  const usage = "usage";
  assert.deepEqual(parseLiveArgs([], usage, { ci: false }), { model: null, select: true });
  assert.deepEqual(parseLiveArgs(["--select"], usage, { ci: false }), { model: null, select: true });
  assert.deepEqual(parseLiveArgs(["unsloth/a"], usage, { ci: false }), { model: "unsloth/a", select: false });
  assert.deepEqual(parseLiveArgs(["unsloth/a", "--select"], usage, { ci: false }), { model: "unsloth/a", select: true });
  assert.throws(() => parseLiveArgs(["unsloth/a"], usage, { requireSelect: true, ci: false }));
  assert.deepEqual(parseLiveArgs([], usage, { requireSelect: true, ci: false }), { model: null, select: true });
  assert.throws(() => parseLiveArgs(["no-slash"], usage, { ci: false }));
  assert.throws(() => parseLiveArgs([], usage, { ci: true }));
});

test("readPrompt leaves real-model prompts unchanged and adds a directive for cheapseek", () => {
  const range = { path: "/sample.txt", offset: 1, limit: 1 };
  const instructions = "Return the first line.";
  assert.equal(
    readPrompt("unsloth/unsloth/Ornith-1.5-122B-GGUF", range, instructions),
    'Call Read exactly once with {"path":"/sample.txt","offset":1,"limit":1}. Return the first line.',
  );
  assert.equal(
    readPrompt("cheapseek/cheapseek", range, instructions),
    'Call Read exactly once with {"path":"/sample.txt","offset":1,"limit":1}. Return the first line. [[call Read {"path":"/sample.txt","offset":1,"limit":1}]]',
  );
});
