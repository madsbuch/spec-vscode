// Type safety and the JSON boundary, as Keel words them (keel.TYP-1..4,
// keel.JSN-1): no type assertions but `as const`, no `!`, no `any`, no
// @ts- comments, and no lint rule switched off by a comment.
import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";

export default tseslint.config(
  { ignores: ["dist/**", "node_modules/**", "*.mjs"] },
  {
    files: ["**/*.{ts,tsx}"],
    plugins: { "react-hooks": reactHooks },
    extends: [tseslint.configs.strictTypeChecked],
    languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } },
    // An eslint-disable comment does nothing (keel.TYP-4).
    linterOptions: { noInlineConfig: true },
    rules: {
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "error",
      "@typescript-eslint/consistent-type-assertions": ["error", { assertionStyle: "never" }],
      "@typescript-eslint/ban-ts-comment": [
        "error",
        { "ts-expect-error": true, "ts-ignore": true, "ts-nocheck": true, "ts-check": false },
      ],
      "@typescript-eslint/restrict-template-expressions": ["error", { allowNumber: true }],
      "no-restricted-properties": [
        "error",
        { object: "JSON", property: "parse", message: "Spec files are parsed only in src/model/schemas.ts, through zod (keel.JSN-1)." },
      ],
    },
  },
);
