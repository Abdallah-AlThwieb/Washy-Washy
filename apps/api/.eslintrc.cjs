/**
 * ESLint 8 legacy config — matches the eslint ^8.57 pin in devDependencies.
 * CI runs `npm run lint` with --max-warnings 0, so anything left as a warning
 * here still fails the build; keep the list short and meaningful.
 */
module.exports = {
  root: true,
  parser: '@typescript-eslint/parser',
  parserOptions: {
    project: './tsconfig.json',
    tsconfigRootDir: __dirname,
    sourceType: 'module',
  },
  plugins: ['@typescript-eslint'],
  extends: [
    'eslint:recommended',
    'plugin:@typescript-eslint/recommended',
  ],
  env: { node: true, jest: true },
  ignorePatterns: ['dist/**', 'node_modules/**', 'prisma/migrations/**', '.eslintrc.cjs'],
  rules: {
    // Nest constructors are `private readonly x: Service` with an empty body.
    'no-empty-function': 'off',
    '@typescript-eslint/no-empty-function': ['error', { allow: ['constructors'] }],
    '@typescript-eslint/no-explicit-any': 'error',
    '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    'no-console': ['error', { allow: ['warn', 'error'] }],
  },
  overrides: [
    {
      // The seed script is a CLI: console.log is the entire user interface.
      files: ['prisma/seed.ts'],
      rules: { 'no-console': 'off' },
    },
    {
      // `any` is allowed ONLY where something outside our type system hands us
      // a value: the raw Fastify request/reply, a gateway's JSON body, an
      // optional SDK loaded through a dynamic import, and Prisma's $on() which
      // its own generated types do not expose. This list is the contract — a
      // new `any` anywhere else is an error, not a warning.
      files: [
        'src/common/guards/rate-limit.guard.ts',
        'src/infra/prisma/prisma.service.ts',
        'src/infra/storage/storage.service.ts',
        'src/modules/auth/auth.controller.ts',
        'src/modules/dispatch/routing.service.ts',
        'src/modules/payments/payments.controller.ts',
        'src/modules/payments/providers/*.provider.ts',
        'src/modules/proofs/proofs.controller.ts',
      ],
      rules: { '@typescript-eslint/no-explicit-any': 'off' },
    },
  ],
};
