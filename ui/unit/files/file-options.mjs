// Isolate viewer actions from rendering and the separately tested save owner.
export function copyNotice() {
  return {
    clear() {  },
    async copy(text, success) { globalThis.fileOptionsFixture.copies.push(text);  },
  };
}
export function textSaveNotice() {
  let generation = 0;
  return {
    clear() { generation++; globalThis.fileOptionsFixture.savedResult = ""; },
    async save(copy) {
      const request = ++generation;
      globalThis.fileOptionsFixture.saves.push(copy);
      const result = await new Promise((resolve, reject) => {
        globalThis.fileOptionsFixture.results.push(resolve);
        globalThis.fileOptionsFixture.rejects.push(reject);
      });
      if (request === generation) globalThis.fileOptionsFixture.savedResult = result;
    },
  };
}
export function renderMarkdown(node) { node.textContent = "Rendered preview"; return true; }
export const renderDiff = renderMarkdown;
export function menuNavigation(menu, actions) { menu.actions = actions; }
export function fileScroll() { return { render: operation => operation, view: operation => { operation(); } }; }

export function toastStack() { return {}; }
