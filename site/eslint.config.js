import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

export default tseslint.config(
    { ignores: ['dist/', 'node_modules/', 'eslint.config.js'] },
    ...tseslint.configs.strictTypeChecked,
    reactHooks.configs.flat.recommended,
    {
        languageOptions: { parserOptions: { projectService: true } },
        rules: {
            '@typescript-eslint/consistent-type-definitions': ['error', 'type'],
            '@typescript-eslint/no-confusing-void-expression': 'off',
            '@typescript-eslint/no-misused-promises': [
                'error',
                { checksVoidReturn: { attributes: false } },
            ],
            '@typescript-eslint/restrict-template-expressions': [
                'error',
                { allowNumber: true },
            ],
            'arrow-body-style': ['error', 'always'],
            curly: 'error',
            eqeqeq: 'error',
        },
    },
    {
        // node:test returns a promise from every test() call and awaits it
        // itself
        files: ['test/**'],
        rules: { '@typescript-eslint/no-floating-promises': 'off' },
    },
);
