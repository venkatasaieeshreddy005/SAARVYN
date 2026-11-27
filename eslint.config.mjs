import js from "@eslint/js";
import react from "eslint-plugin-react";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";

export default [
  { ignores: ["**/node_modules/**", "**/dist/**", "ai/**", "notebooks/**", "docs/**", "data/**", "models/**", "storage/**", "infra/k6/**", "frontend/public/**"] },
  js.configs.recommended,
  {
    files: ["backend/**/*.js", "shared/**/*.{js,mjs}", "infra/**/*.mjs", "*.js", "*.mjs"],
    languageOptions: { ecmaVersion: "latest", sourceType: "module", globals: { ...globals.node } },
    rules: { "no-unused-vars": ["warn", { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrors: "none" }] },
  },
  {
    files: ["backend/test/**/*.js", "shared/test/**/*.js", "frontend/test/**/*.{js,jsx}"],
    languageOptions: { globals: { ...globals.node, ...globals.vitest } },
  },
  {
    files: ["frontend/**/*.{js,jsx}"],
    plugins: { react, "react-hooks": reactHooks },
    languageOptions: { ecmaVersion: "latest", sourceType: "module", parserOptions: { ecmaFeatures: { jsx: true } }, globals: { ...globals.browser, ...globals.node } },
    settings: { react: { version: "19" } },
    rules: {
      ...react.configs.recommended.rules,
      ...react.configs["jsx-runtime"].rules,
      "react/prop-types": "off",
      "react/no-unescaped-entities": "off",
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",
      "no-unused-vars": ["warn", { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrors: "none" }],
    },
  },
];
