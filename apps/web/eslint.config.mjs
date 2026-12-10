import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    files: ["**/*.{js,jsx,mjs,ts,tsx,mts,cts}"],
    rules: {
      "@typescript-eslint/no-explicit-any": "warn",
      "@typescript-eslint/no-unused-vars": "warn",
      "@typescript-eslint/no-require-imports": "off",
      "prefer-const": "warn",
      // React Compiler adoption advisories. The compiler is not enabled in next.config,
      // so these refactor suggestions stay visible as warnings without blocking CI.
      // Correctness rules (rules-of-hooks, exhaustive-deps, refs) remain errors.
      "react-hooks/set-state-in-effect": "warn",
      "react-hooks/preserve-manual-memoization": "warn",
      "react-hooks/immutability": "warn",
    },
  },
  // Permanent CI Guard: Ban direct expo-haptics import on Web
  {
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "expo-haptics",
              message: "Direct use of expo-haptics is banned on Web. Use apps/web/lib/haptics.ts instead.",
            },
          ],
        },
      ],
    },
  },
  // Permanent CI Guard: Ban raw navigator.vibrate outside apps/web/lib/haptics.ts
  {
    ignores: [
      "**/lib/haptics.ts",
      "**/app/(app)/users/MobileUserCard.tsx", // Legacy site (scheduled for migration in Run 3)
      "**/components/ui/PullToRefresh.tsx",    // Legacy site (scheduled for migration in Run 3)
    ],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "MemberExpression[object.name='navigator'][property.name='vibrate']",
          message: "Direct use of navigator.vibrate is banned outside apps/web/lib/haptics.ts. Use the canonical haptics API.",
        },
      ],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    ".open-next/**",
    "dist/**",
    "coverage/**",
    "playwright-report/**",
    "test-results/**",
    ".playwright-auth/**",
  ]),
]);

export default eslintConfig;
