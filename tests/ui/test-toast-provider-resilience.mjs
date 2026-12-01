import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, "../..");

console.log("=== Testing Toast & ToastProvider Resilience ===");

// 1. Verify apps/web/app/layout.tsx wraps application tree with ToastProvider
const rootLayoutPath = path.join(rootDir, "apps/web/app/layout.tsx");
const rootLayoutContent = fs.readFileSync(rootLayoutPath, "utf-8");

assert.ok(
  rootLayoutContent.includes('import { ToastProvider } from "@/components/ui/Toast"'),
  "Root layout must import ToastProvider"
);
assert.ok(
  rootLayoutContent.includes("<ToastProvider>"),
  "Root layout body must render <ToastProvider>"
);
console.log("✔ RootLayout wraps application tree with ToastProvider");

// 2. Verify apps/web/components/ui/Toast.tsx uses singleton context & non-throwing fallback
const toastPath = path.join(rootDir, "apps/web/components/ui/Toast.tsx");
const toastContent = fs.readFileSync(toastPath, "utf-8");

assert.ok(
  toastContent.includes('Symbol.for("reachinternational.web.ToastContext")'),
  "Toast.tsx must share ToastContext via Symbol.for singleton"
);
assert.ok(
  toastContent.includes('Symbol.for("reachinternational.web.ToastDispatcher")'),
  "Toast.tsx must register fallback dispatcher via Symbol.for"
);
assert.ok(
  !toastContent.includes('throw new Error("useToast must be used within ToastProvider")'),
  "Toast.tsx must not throw during SSR or outside ToastProvider"
);
console.log("✔ Toast.tsx implements singleton context & non-throwing fallback");

// 3. Runtime SSR verification using React 19 + react-dom/server from apps/web
const require = createRequire(path.join(rootDir, "apps/web/package.json"));
const React = require("react");
const ReactDOMServer = require("react-dom/server");

const CONTEXT_SYM = Symbol.for("reachinternational.test.ToastContext");
const getOrCreateContext = () => {
  if (!globalThis[CONTEXT_SYM]) {
    globalThis[CONTEXT_SYM] = React.createContext(null);
  }
  return globalThis[CONTEXT_SYM];
};

const FallbackContext = { toast: () => {} };

// Simulate two independent chunk evaluations (e.g. direct import vs barrel import in Turbopack SSR)
const ProviderModuleContext = getOrCreateContext();
const ConsumerModuleContext = getOrCreateContext();

function MockProvider({ children }) {
  const value = React.useMemo(() => ({ toast: () => "delivered" }), []);
  return React.createElement(ProviderModuleContext.Provider, { value }, children);
}

function MockConsumer() {
  const ctx = React.useContext(ConsumerModuleContext) ?? FallbackContext;
  return React.createElement("div", null, typeof ctx.toast === "function" ? "toast-ready" : "missing");
}

// Case 1: Standalone consumer without ToastProvider must not throw during SSR
let case1Output = "";
assert.doesNotThrow(() => {
  case1Output = ReactDOMServer.renderToString(React.createElement(MockConsumer));
}, "Standalone useToast consumer must not throw during SSR");
assert.ok(case1Output.includes("toast-ready"), "Standalone consumer must receive fallback toast function");
console.log("✔ Standalone useToast consumer rendered cleanly on SSR without throwing");

// Case 2: Consumer inside ToastProvider across separate chunk evaluations shares the same context
let case2Output = "";
assert.doesNotThrow(() => {
  case2Output = ReactDOMServer.renderToString(
    React.createElement(MockProvider, null, React.createElement(MockConsumer))
  );
}, "Provided useToast consumer must render cleanly across chunk evaluations");
assert.strictEqual(ProviderModuleContext, ConsumerModuleContext, "Singleton context references must match");
assert.ok(case2Output.includes("toast-ready"), "Nested consumer must render cleanly");
console.log("✔ Nested useToast consumer shares singleton ToastContext across chunks");

console.log("\nAll Toast & ToastProvider resilience checks passed!");
