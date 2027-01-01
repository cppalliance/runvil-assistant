// Shared model discovery and prompt helpers for local live desktop checks.
import { setTimeout as delay } from "node:timers/promises";

const NON_CHAT = /(?:^|[-_/.])(embed|embedding|embeddings|rerank|reranker|whisper|tts|ocr)(?=$|[-_/.])/i;
const CHAT_HINT = /(?:^|[-_/.])(instruct|chat|it)(?=$|[-_/.])/i;
const MOE_SIZE = /(?:^|[-_/.])(\d+)x(\d+(?:\.\d+)?)([bt])(?=$|[-_/.])/gi;
const PARAM_SIZE = /(?:^|[-_/.])(\d+(?:\.\d+)?)([bt])(?=$|[-_/.])/gi;

function stripProvider(selector) {
  const slash = selector.indexOf("/");
  return slash === -1 ? selector : selector.slice(slash + 1);
}

export function parameterBillions(selector) {
  const name = stripProvider(selector);
  let best = 0;
  for (const match of name.matchAll(MOE_SIZE)) {
    const scale = match[3].toLowerCase() === "t" ? 1000 : 1;
    best = Math.max(best, Number(match[1]) * Number(match[2]) * scale);
  }
  for (const match of name.matchAll(PARAM_SIZE)) {
    const scale = match[2].toLowerCase() === "t" ? 1000 : 1;
    best = Math.max(best, Number(match[1]) * scale);
  }
  return best;
}

function rankUnsloth(selector, limit) {
  const loaded = Number.isInteger(limit) && limit > 0 ? 1 : 0;
  const params = parameterBillions(selector);
  const context = loaded ? limit : 0;
  const chat = CHAT_HINT.test(stripProvider(selector)) ? 1 : 0;
  return [loaded, params, context, chat];
}

function compareRank(a, b) {
  for (let i = 0; i < a.rank.length; i++) {
    if (a.rank[i] !== b.rank[i]) return b.rank[i] - a.rank[i];
  }
  return a.selector.localeCompare(b.selector);
}

export function chooseBestUnslothModel(models) {
  if (!models || typeof models !== "object") return null;
  const candidates = Object.entries(models)
    .filter(([selector]) => selector.startsWith("unsloth/") && !NON_CHAT.test(stripProvider(selector)))
    .map(([selector, limit]) => ({ selector, rank: rankUnsloth(selector, limit) }))
    .sort(compareRank);
  return candidates[0]?.selector ?? null;
}

export function chooseFallbackModel(models) {
  if (!models || typeof models !== "object") return null;
  const selectors = Object.keys(models).filter(selector => selector.startsWith("cheapseek/")).sort();
  if (selectors.includes("cheapseek/cheapseek")) return "cheapseek/cheapseek";
  return selectors.find(selector => !selector.endsWith("-echo")) ?? selectors[0] ?? null;
}

export function parseLiveArgs(argv, usage, { requireSelect = false, ci = Boolean(process.env.CI) } = {}) {
  if (ci) throw Error(usage);
  const args = [...argv];
  if (args.length === 0) return { model: null, select: true };
  if (args.length === 1 && args[0] === "--select") return { model: null, select: true };
  const [model, ...extra] = args;
  const select = extra.length === 1 && extra[0] === "--select";
  if (!model?.includes("/") || (extra.length && !select) || (requireSelect && !select)) {
    throw Error(usage);
  }
  return { model, select };
}

export function readPrompt(model, range, instructions) {
  const args = JSON.stringify(range);
  const base = `Call Read exactly once with ${args}. ${instructions}`;
  return model.startsWith("cheapseek/") ? `${base} [[call Read ${args}]]` : base;
}

export async function discoverLiveModel(launch) {
  const desktop = await launch();
  try {
    const { page } = desktop;
    const ready = Promise.withResolvers();
    const requests = new Map();
    const catalogs = new Map();
    page.on("websocket", socket => {
      socket.on("framesent", ({ payload }) => {
        const wire = JSON.parse(String(payload));
        if (wire.kind === "browse") requests.set(wire.id, wire.provider);
      });
      socket.on("framereceived", ({ payload }) => {
        const wire = JSON.parse(String(payload));
        if (wire.kind === "ready") ready.resolve(wire.providers ?? []);
        if (wire.kind === "catalog" && requests.has(wire.id)) {
          catalogs.get(requests.get(wire.id))?.resolve(wire.models ?? null);
          requests.delete(wire.id);
        }
      });
    });
    await page.reload();
    await page.waitForFunction(() => document.querySelector("#connection")?.textContent === "");
    const providers = await Promise.race([ready.promise, delay(10_000, [], { ref: false })]);
    for (const provider of providers) catalogs.set(provider, Promise.withResolvers());
    await page.getByTitle("Select model").click();

    const loadCatalog = async provider => {
      if (!providers.includes(provider)) return null;
      // The picker lists providers sequentially; a preferred provider can be last.
      return Promise.race([catalogs.get(provider).promise, delay(15_000 * providers.length, null, { ref: false })]);
    };

    const unsloth = chooseBestUnslothModel(await loadCatalog("unsloth"));
    if (unsloth) {
      process.stderr.write(`[live] Selected ${unsloth} (best available unsloth model)\n`);
      return unsloth;
    }

    const fallback = chooseFallbackModel(await loadCatalog("cheapseek"));
    if (fallback) {
      process.stderr.write(`[live] Selected ${fallback} (fallback; no unsloth model available)\n`);
      return fallback;
    }

    throw Error("No live model available from unsloth or cheapseek. Start Unsloth or CheapSeek, or pass an explicit selector.");
  } finally {
    await desktop.page.locator("#picker").evaluate(picker => {
      if (picker.matches(":popover-open")) picker.hidePopover();
    }).catch(() => {});
    await desktop.close(true);
  }
}
