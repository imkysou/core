import antfu from '@antfu/eslint-config';

export default antfu({
    stylistic: {
        semi: true,
        indent: 4,
        quotes: 'single',
        overrides: {
            'style/brace-style': ['error', '1tbs', { allowSingleLine: true }],
        },
    },
    rules: {
        'no-template-curly-in-string': 'off',
    },
});
