// Preserve timer callbacks and timing. Existing UI clocks may keep a completed
// jsdom worker alive; they must not prevent the test runner from draining output.
const interval = globalThis.setInterval;
globalThis.setInterval = (...args) => {
 const handle = interval(...args);
 handle.unref?.();
 return handle;
};
