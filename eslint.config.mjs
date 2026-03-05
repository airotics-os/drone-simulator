import nextConfig from "eslint-config-next";

const eslintConfig = [
  ...nextConfig.map((config) => {
    if (config.name === "next/typescript") {
      return {
        ...config,
        rules: {
          ...config.rules,
          "@typescript-eslint/no-unused-vars": "warn",
          "@typescript-eslint/no-explicit-any": "off",
        },
      };
    }
    if (config.name === "next") {
      return {
        ...config,
        rules: {
          ...config.rules,
          "react-hooks/refs": "warn",
          "react-hooks/purity": "warn",
          "react-hooks/set-state-in-effect": "warn",
        },
      };
    }
    return config;
  }),
  {
    ignores: ["public/Cesium/**"],
  },
];

export default eslintConfig;
