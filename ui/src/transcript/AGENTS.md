# transcript

Owns turn skeleton DOM, safe Markdown and code blocks, public Markdown extraction, shared in-view search across transcripts and file previews, turn jumping, and window-local turn bookmarks. It refuses to own live turn state, clipboard or export execution, sidebar chat search, or composer draft search. Untrusted Markdown renders into inert DOM, and temporary search disclosures restore or cancel cleanly when turns change.
