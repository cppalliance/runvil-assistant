export function archivedChats(host) {
  const view = { trigger: document.createElement("button"), open() {}, sync() {},
    async restoreAndOpen(id, after) { if (await host.restore(id) === null) { host.select(id); after?.(); } },
  };
  globalThis.archivePicker = { host, view };
  return view;
}
