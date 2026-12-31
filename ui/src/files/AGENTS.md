# files

Owns the file panel, tabs, immutable text and code snapshots, diff previews, sidebar project trees, project pins and renames, filename mention lookup, and reviewed project instruction sharing. It refuses to own host filesystem access, prompt quotes, per-chat instructions, or Markdown and search rendering. Project files resolve strictly by project identity and virtual project paths, while snapshot tabs stay immutable.
