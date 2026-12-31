# assistant-chat

Drives a single conversation turn across model sampling, tool reviews, context compaction, and live steering. It refuses to own multi-chat task lifetimes or durable journal storage. Every tool call pairs with a durable acknowledgment before the loop advances, and private replay data binds to its original model, endpoint, and dialect. Context compaction keeps public history intact until a validated replacement fits.
