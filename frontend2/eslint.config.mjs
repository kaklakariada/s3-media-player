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
    },
    {
        // Rules that need type information, e.g. no-floating-promises: a promise that is
        // neither awaited nor handled hides its failure
        files: ["**/*.ts"],
        plugins: {
            "@typescript-eslint": tsPlugin
        },
        rules: {
            ...tsPlugin.configs["recommended-type-checked-only"].rules
        }
    },
    {
        // The fakes implement async interfaces without awaiting, and tests patch methods of
        // prototypes with vi.spyOn
        files: ["**/*.test.ts", "src/test/**/*.ts"],
        rules: {
            "@typescript-eslint/require-await": "off",
            "@typescript-eslint/unbound-method": "off"
        }
    }
];
