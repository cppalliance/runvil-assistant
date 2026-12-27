import { z } from "zod";
import { restoredTurn } from "./turn-recovery";
import type { Event, Reply } from "./protocol";

const project = z.object({ id: z.string(), name: z.string() });
const update = z.object({
  id: z.string(), text: z.string(),
  tokens: z.uint32().nullable(), window: z.uint32().positive().nullable(),
});
const reply = update.extend({ partial: z.boolean(), elapsedMs: z.uint32() }) satisfies z.ZodType<Reply>;

const schema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("ready"),
    resume: z.object({
      id: z.string(), approval: z.uint32().positive().nullable(), steering: z.string().nullable(), through: z.uint32(),
    }).nullable(),
    restore: restoredTurn.nullable(),
    projects: z.array(project),
    unsaved: z.boolean(),
    providers: z.array(z.string()),
    models: z.record(z.string(), z.string()),
    drafts: z.object({
      appearance: z.object({
        light: z.boolean(), hidePinned: z.boolean(), hideProjects: z.boolean(), pinnedProjects: z.array(z.string()),
      }),
      items: z.array(z.object({
        id: z.uuid(), project: z.string().nullable(), pinned: z.boolean(), text: z.string(),
        model: z.string(), title: z.string().nullable(), effort: z.string().nullable(),
      })),
      selected: z.int().nonnegative().nullable(),
    }).nullable(),
  }),
  z.object({ kind: z.literal("projectPicked"), project: project.nullable(), failed: z.boolean() }),
  z.object({
    kind: z.literal("folder"), id: z.string(), error: z.string().nullable(),
    entries: z.array(z.object({ name: z.string(), directory: z.boolean() })).nullable(),
  }),
  z.object({ kind: z.literal("filePreview"), id: z.string(), text: z.string().nullable(), error: z.string().nullable() }),
  z.object({ kind: z.literal("fileMatches"), id: z.string(), paths: z.array(z.string()).nullable() }),
  z.object({ kind: z.literal("projectRenamed"), project: project.nullable() }),
  z.object({ kind: z.literal("projectRemoved"), id: z.string(), removed: z.boolean() }),
  z.object({ kind: z.literal("storage"), unsaved: z.boolean() }),
  z.object({
    kind: z.literal("mcpServers"), id: z.string(),
    servers: z.array(z.object({ name: z.string(), configurationError: z.boolean() })).nullable(),
  }),
  z.object({
    kind: z.literal("mcp"), id: z.string(), step: z.int().positive(),
    server: z.string(), tool: z.string(), arguments: z.string(),
  }),
  z.object({ kind: z.literal("levels"), model: z.string(), levels: z.array(z.string()) }),
  z.object({
    kind: z.literal("catalog"), id: z.string(),
    models: z.record(z.string(), z.uint32().positive().nullable()).nullable(),
  }),
  z.object({ kind: z.literal("deletion"), thread: z.string(), removed: z.boolean() }),
  z.object({
    kind: z.literal("review"), id: z.string(), step: z.int().positive(),
    automatic: z.boolean(), command: z.string(), directory: z.string(), timeoutMs: z.uint32().positive(),
  }),
  z.object({
    kind: z.literal("passages"), id: z.string(), step: z.int().positive(),
    project: z.string().nullable(), path: z.string(), query: z.string(),
  }),
  z.object({
    kind: z.literal("grep"), id: z.string(), step: z.int().positive(),
    project: z.string().nullable(), path: z.string(), pattern: z.string(), options: z.array(z.string()),
  }),
  z.object({
    kind: z.literal("glob"), id: z.string(), step: z.int().positive(),
    project: z.string(), path: z.string(), pattern: z.string(),
  }),
  z.object({
    kind: z.literal("listDir"), id: z.string(), step: z.int().positive(),
    project: z.string(), path: z.string(), ignore: z.array(z.string()),
  }),
  z.object({
    kind: z.literal("read"), id: z.string(), step: z.int().positive(),
    automatic: z.boolean(), project: z.string().nullable(),
    path: z.string(), offset: z.int32().nullable(), limit: z.uint32().nullable(),
  }),
  z.object({
    kind: z.literal("output"), id: z.string(), step: z.int().positive(),
    durationMs: z.uint32().nullable(),
    outcome: z.enum(["completed", "failed", "declined"]), exit: z.int32().nullable(), text: z.string(),
  }),
  z.object({ kind: z.literal("toolStarted"), id: z.string(), step: z.int().positive() }),
  z.object({ kind: z.literal("blocked"), id: z.string(), step: z.int().positive(), reason: z.string() }),
  z.object({ kind: z.literal("steerRejected"), id: z.string(), request: z.string(), message: z.string() }),
  z.object({ kind: z.literal("steered"), id: z.string(), request: z.string(), text: z.string() }),
  update.extend({ kind: z.literal("update") }),
  z.object({ kind: z.literal("preview"), id: z.string(), text: z.string() }),
  reply.extend({ kind: z.literal("answer") }),
  z.object({ kind: z.literal("failed"), id: z.string(), message: z.string() }),
  z.object({ kind: z.literal("stopped"), id: z.string() }),
]);

// Every decoded value must fit the wire type, and every wire kind needs a
// decoder. Assigning to ZodType<Event> alone misses omitted variants.
type Covered<T extends { kind: z.output<typeof schema>["kind"] }> = z.ZodType<T>;
export const message: Covered<Event> = schema;
