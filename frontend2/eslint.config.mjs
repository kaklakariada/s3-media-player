import js from "@eslint/js";
import tsParser from "@typescript-eslint/parser";
import tsPlugin from "@typescript-eslint/eslint-plugin";
import globals from "globals";

export default [
    {
        ignores: ["build/**", "coverage/**", "node_modules/**"]
    },
    js.configs.recommended,
    {
        files: ["deploy/**/*.js"],
        languageOptions: {
            globals: globals.node
        }
    },
    {
        files: ["**/*.ts"],
        languageOptions: {
            parser: tsParser,
            parserOptions: {
                ecmaVersion: "latest",
                sourceType: "module"
            },
            globals: globals.browser
        },
        plugins: {
            "@typescript-eslint": tsPlugin
        },
        rules: {
            ...tsPlugin.configs.recommended.rules,
            "no-undef": "off"
        }
    },
    {
        // Fails on any use of an API marked @deprecated, in our code or in a library
        files: ["**/*.ts", "deploy/**/*.js"],
        languageOptions: {
            parser: tsParser,
            parserOptions: {
                // The rule needs type information
                projectService: {
                    // Files outside of tsconfig.json
                    allowDefaultProject: ["vite.config.ts", "frontend-config.example.ts", "deploy/*.js"]
                },
                tsconfigRootDir: import.meta.dirname
            }
        },
        plugins: {
            "@typescript-eslint": tsPlugin
        },
        rules: {
            "@typescript-eslint/no-deprecated": "error"
        }
    }
];
