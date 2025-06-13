import { dirname } from "path";
import { fileURLToPath } from "url";
import { FlatCompat } from "@eslint/eslintrc";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const compat = new FlatCompat({
  baseDirectory: __dirname,
});

const eslintConfig = [
  ...compat.extends("next/core-web-vitals", "next/typescript"),
  {
    ignores: [
      ".next/**",
      "out/**", 
      "public/Cesium/**",
      "node_modules/**",
      ".env*",
      ".vscode/**",
      ".idea/**",
      ".DS_Store",
      "Thumbs.db"
    ],
  },
];

export default eslintConfig;
