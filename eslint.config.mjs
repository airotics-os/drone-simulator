import js from "@eslint/js";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "dist/**",
      ".next/**",
      "public/Cesium/**",
      "server/target/**",
      "mavlink/**",
      "backend/**",
    ],
  },
  {
    files: ["**/*.{ts,tsx}"],
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    languageOptions: { ecmaVersion: 2022, globals: globals.browser },
    plugins: {
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      "react-refresh/only-export-components": "off",
      "@typescript-eslint/no-unused-vars": "warn",
      "@typescript-eslint/no-explicit-any": "off",
      "react-hooks/refs": "warn",
      "react-hooks/purity": "warn",
      "react-hooks/set-state-in-effect": "warn",
      "react-hooks/immutability": "warn",
      "react-hooks/static-components": "warn",
      // Not enabled by the previous eslint-config-next setup; existing code
      // relies on intentional empty catch blocks etc. Warn, don't fail.
      "no-empty": "warn",
      "no-empty-pattern": "warn",
      "no-useless-assignment": "warn",
      "no-irregular-whitespace": "warn",
      "prefer-const": "warn",
      "@typescript-eslint/no-unused-expressions": "warn",
    },
  },
);
