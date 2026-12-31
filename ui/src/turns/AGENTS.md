# turns

Owns live turn submission, replay cursors, live and historical answer display, tool activity, approval decisions, stop requests, and browser-session recovery keys. It refuses to own host execution, prompt queues, or transcript skeleton rendering. Approvals and stop requests bind to exact conversation and turn identities, provisional previews stay separate from committed events, and reconnects reconcile rather than resending automatically.
