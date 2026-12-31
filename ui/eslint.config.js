import ts from "typescript-eslint";

export default [
  ...ts.configs.strictTypeChecked,
  {
    languageOptions: { parserOptions: { projectService: true } },
    rules: {
      "@typescript-eslint/explicit-module-boundary-types": "error",
      "@typescript-eslint/consistent-type-imports": "error",
      "@typescript-eslint/switch-exhaustiveness-check": "error",
    },
  },
  {
    files: ["src/**/*.ts"],
    ignores: ["src/shell/**"],
    rules: {
      "no-restricted-imports": ["error", {
        patterns: [{
          group: ["@tauri-apps/*"],
          message: "Isolate native client-device hooks inside src/shell/ behind capability checks.",
        }],
      }],
    },
  },
];
