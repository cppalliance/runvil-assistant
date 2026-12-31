export const element = () => ({});
export const queueView = () => () => {};
export const promptRecall = () => ({ sync() {} });
export const composerExpand = () => ({ sync() {}, collapse() {} });
export const chatInstructions = () => ({ sync() {} });
export const queuedEdit = (_queue, _prompt, actions) => {
  globalThis.captureQueuedEdit?.(actions);
  return { sync() {}, undo: () => false };
};
