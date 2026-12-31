// Scope: Exhaustive Zod wire-event decoder validating untrusted WebSocket frames against the protocol Event union.
// Excludes: WebSocket handshake ordering and reconnect backoff (connection.ts) and event state transitions (app.ts, turns/, chats/, composer/, files/, models/).

import { z } from "zod";
import { chatInstructionsText } from "../composer/chat-instructions";
import { restoredTurn } from "../turns/turn-recovery";
import type { Event, Reply, TurnEvent } from "../protocol";
import {
  MAX_TOOL_CALLS,
  MAX_IDLE_DRAFTS,
  MAX_SAVED_QUEUES,
  MAX_SAVED_QUEUED_MESSAGES,
} from "../protocol";

const project = z.object({ id: z.string(), name: z.string() });

const update = z.object({
  id: z.string(),
  text: z.string(),
  tokens: z.uint32().nullable(),
  window: z.uint32().positive().nullable(),
});

const reply = update.extend({
  partial: z.boolean(),
  elapsedMs: z.uint32(),
  incompleteReason: z.enum(["tokenLimit", "contentFilter"]).nullable().default(null),
}) satisfies z.ZodType<Reply>;

const turnKey = z.object({ thread: z.string(), id: z.string() });
const readRevision = z.object({ terminal: z.string().nullable(), edit: z.string() });
const readThread = z.string().min(1).max(64);
const readState = z.object({
  thread: readThread,
  revision: readRevision,
  attention: z.enum(["read", "result", "reminder"]),
});
const readSnapshot = z.object({
  states: z.array(
    z.discriminatedUnion("kind", [
      readState.extend({ kind: z.literal("available") }),
      z.object({ kind: z.literal("unavailable"), thread: readThread }),
    ]),
  ),
}).refine(value => new Set(value.states.map(state => state.thread)).size === value.states.length);

const readResult = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("saved"), state: readState }),
  z.object({ kind: z.literal("changed"), state: readState }),
  z.object({
    kind: z.literal("unavailable"),
    reason: z.enum(["missing", "history", "storage", "busy"]),
  }),
]);

const turnSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("permission"),
    id: z.string(),
    step: z.uint32().positive(),
    request: z.uint32().positive(),
    action: z.string(),
    target: z.string(),
    details: z.array(z.tuple([z.string(), z.string()])),
    automatic: z.boolean(),
  }),
  z.object({
    kind: z.literal("permissionResolved"),
    id: z.string(),
    step: z.uint32().positive(),
    request: z.uint32().positive(),
    approved: z.boolean(),
  }),
  z.object({
    kind: z.literal("approvalsForTurn"),
    id: z.string(),
    step: z.uint32().positive(),
    request: z.uint32().positive(),
  }),
  z.object({
    kind: z.literal("toolProgress"),
    id: z.string(),
    step: z.uint32().positive(),
    text: z.string(),
  }),
  z.object({
    kind: z.literal("started"),
    id: z.string(),
    step: z.uint32().positive(),
  }),
  z.object({
    kind: z.literal("output"),
    id: z.string(),
    step: z.int().positive(),
    durationMs: z.uint32().nullable(),
    outcome: z.enum(["completed", "failed", "declined"]),
    text: z.string(),
  }),
  z.object({
    kind: z.literal("toolStarted"),
    id: z.string(),
    step: z.uint32().positive(),
    name: z.string(),
  }),
  z.object({
    kind: z.literal("blocked"),
    id: z.string(),
    step: z.int().positive(),
    reason: z.string(),
  }),
  z.object({
    kind: z.literal("steered"),
    id: z.string(),
    request: z.string(),
    text: z.string(),
  }),
  update.extend({ kind: z.literal("update") }),
  z.object({
    kind: z.literal("preview"),
    id: z.string(),
    text: z.string(),
  }),
  z.object({
    kind: z.literal("interruptedAnswer"),
    id: z.string(),
    text: z.string(),
    truncated: z.boolean(),
  }),
  reply.extend({ kind: z.literal("answer") }).refine(value => value.partial || value.incompleteReason === null),
  z.object({
    kind: z.literal("failed"),
    id: z.string(),
    message: z.string(),
  }),
  z.object({
    kind: z.literal("stopped"),
    id: z.string(),
  }),
]);

type CoveredTurn<T extends { kind: z.output<typeof turnSchema>["kind"] }> = z.ZodType<T>;
const turn: CoveredTurn<TurnEvent> = turnSchema;

const schema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("readStates"), snapshot: readSnapshot }),
  z.object({
    kind: z.literal("readStateResult"),
    request: z.uuid(),
    thread: readThread,
    result: readResult,
  }).refine(value => value.result.kind === "unavailable" || value.result.state.thread === value.thread),
  z.object({
    kind: z.literal("pluginDetails"),
    id: z.uuid(),
    name: z.string(),
    result: z.discriminatedUnion("kind", [
      z.object({
        kind: z.literal("ready"),
        plugin: z.object({
          name: z.string(),
          version: z.string(),
          packs: z.array(
            z.object({
              name: z.string(),
              description: z.string(),
              tools: z.array(
                z.object({
                  name: z.string(),
                  title: z.string().nullable(),
                  description: z.string(),
                }),
              ),
            }),
          ),
        }),
      }),
      z.object({
        kind: z.literal("failed"),
        error: z.enum(["notFound", "unavailable", "tooLarge"]),
      }),
    ]),
  }),
  z.object({
    kind: z.literal("ready"),
    readStates: readSnapshot,
    active: z.array(turnKey).max(64),
    archivedThreads: z.array(z.uuid()),
    idleDraftRecovery: z.array(
      z.object({
        thread: z.uuid(),
        submission: z.uuid(),
        state: z.enum(["unused", "used", "unavailable"]),
      }),
    ).max(MAX_IDLE_DRAFTS),
    queuedDraftRecovery: z.array(
      z.object({
        thread: z.uuid(),
        submission: z.uuid(),
        state: z.enum(["unused", "used", "unavailable"]),
      }),
    ).max(MAX_SAVED_QUEUES * MAX_SAVED_QUEUED_MESSAGES),
    projects: z.array(project),
    unsaved: z.boolean(),
    approvalsDisabled: z.boolean(),
    providers: z.array(z.string()),
    plugins: z.array(z.object({ name: z.string(), version: z.string() })),
    models: z.record(z.string(), z.string()),
    drafts: z.object({
      chatSettings: z.array(
        z.object({
          id: z.uuid(),
          title: z.string().nullable(),
          pinned: z.boolean(),
          chatInstructions: chatInstructionsText,
        }),
      ),
      idleDrafts: z.array(
        z.object({
          thread: z.uuid(),
          submission: z.uuid(),
          text: z.string(),
        }),
      ).max(MAX_IDLE_DRAFTS),
      queuedDrafts: z.array(
        z.object({
          thread: z.uuid(),
          rows: z.array(
            z.object({
              message: z.object({
                id: z.uuid(),
                text: z.string(),
                plugins: z.array(z.string()).nullable(),
              }),
              reference: z.boolean(),
            }),
          ).max(MAX_SAVED_QUEUED_MESSAGES),
        }),
      ).max(MAX_SAVED_QUEUES),
      appearance: z.object({
        hidePinned: z.boolean(),
        hideProjects: z.boolean(),
        pinnedProjects: z.array(z.string()),
        theme: z.enum(["light", "dark", "system"]),
        sendKey: z.enum(["enter", "ctrlEnter"]),
        taskbarAttention: z.enum(["all", "approvals", "off"]),
      }),
      items: z.array(
        z.object({
          id: z.uuid(),
          project: z.string().nullable(),
          pinned: z.boolean(),
          text: z.string(),
          model: z.string(),
          title: z.string().nullable(),
          effort: z.string().nullable(),
          maxTokens: z.uint32().positive().nullable(),
          maxToolCalls: z.int().min(1).max(MAX_TOOL_CALLS).nullable().default(null),
          chatInstructions: chatInstructionsText,
          plugins: z.array(z.string()).nullable(),
        }),
      ),
      selected: z.int().nonnegative().nullable(),
    }).nullable(),
  }),
  z.object({
    kind: z.literal("archiveResult"),
    thread: z.uuid(),
    archived: z.boolean(),
    error: z.string().nullable(),
  }),
  z.object({
    kind: z.literal("resumed"),
    key: turnKey,
    resume: z.object({
      id: z.string(),
      approval: z.object({
        step: z.uint32().positive(),
        request: z.uint32().positive(),
      }).nullable(),
      approvalsForTurn: z.boolean(),
      steering: z.string().nullable(),
      through: z.uint32(),
    }).nullable(),
    restore: restoredTurn.nullable(),
  }),
  z.object({
    kind: z.literal("history"),
    turn: z.object({
      input: restoredTurn.shape.input,
      events: z.array(turn),
      elapsedMs: z.uint32(),
    }).refine(value =>
      value.events.every(event => event.id === value.input.id)
      && ["answer", "failed", "stopped"].includes(value.events.at(-1)?.kind ?? ""),
    ),
  }),
  z.object({ kind: z.literal("historyComplete") }),
  z.object({ kind: z.literal("historyError"), message: z.string() }),
  z.object({
    kind: z.literal("projectPicked"),
    project: project.nullable(),
    failed: z.boolean(),
  }),
  z.object({
    kind: z.literal("folder"),
    id: z.string(),
    error: z.string().nullable(),
    entries: z.array(
      z.object({
        name: z.string(),
        directory: z.boolean(),
      }),
    ).nullable(),
  }),
  z.object({
    kind: z.literal("filePreview"),
    id: z.string(),
    error: z.string().nullable(),
    content: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("text"), text: z.string() }),
      z.object({
        kind: z.literal("image"),
        data: z.string().regex(/^data:image\/(?:jpeg|png);base64,/),
      }),
    ]).nullable(),
  }),
  z.object({
    kind: z.literal("fileMatches"),
    id: z.string(),
    paths: z.array(z.string()).nullable(),
  }),
  z.object({ kind: z.literal("projectRenamed"), project: project.nullable() }),
  z.object({ kind: z.literal("projectRemoved"), id: z.string(), removed: z.boolean() }),
  z.object({ kind: z.literal("storage"), unsaved: z.boolean() }),
  z.object({
    kind: z.literal("mcpServers"),
    id: z.string(),
    servers: z.array(
      z.object({
        name: z.string(),
        configurationError: z.boolean(),
      }),
    ).nullable(),
  }),
  z.object({
    kind: z.literal("levels"),
    model: z.string(),
    levels: z.array(z.string()),
  }),
  z.object({
    kind: z.literal("catalog"),
    id: z.string(),
    models: z.record(z.string(), z.uint32().positive().nullable()).nullable(),
  }),
  z.object({ kind: z.literal("deletion"), thread: z.string(), removed: z.boolean() }),
  z.object({ kind: z.literal("approvalMode"), disabled: z.boolean() }),
  z.object({ kind: z.literal("enableApprovalsResult"), error: z.string().nullable() }),
  z.object({
    kind: z.literal("steerRejected"),
    key: turnKey,
    request: z.string(),
    message: z.string(),
  }),
  z.object({ kind: z.literal("turn"), key: turnKey, event: turn }),
]);

// Every decoded value must fit the wire type, and every wire kind needs a
// decoder. Assigning to ZodType<Event> alone misses omitted variants.
type Covered<T extends { kind: z.output<typeof schema>["kind"] }> = z.ZodType<T>;
export const message: Covered<Event> = schema;
