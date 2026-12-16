import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Desktop-sync duplicates ("file 2.tsx") are not part of the app
    "**/* 2.*",
  ]),
  // React Compiler advisories. The flagged code works as intended (mounted checks, server components building
  // <select> helpers, a cookie write inside a click handler, vendored animation bits); kept visible as warnings
  // rather than rewritten during the pilot freeze window. See DECISIONS.md (V4 A-2).
  {
    rules: {
      "react-hooks/set-state-in-effect": "warn",
      "react-hooks/refs": "warn",
      "react-hooks/static-components": "warn",
      "react-hooks/immutability": "warn",
    },
  },
]);

export default eslintConfig;
