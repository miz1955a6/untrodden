import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';
import prettier from 'eslint-config-prettier';

// 層の依存は ui → app → infra / worker → core の一方向だけ(機能設計書「構成」)。
// 下の層から上の層を読み込んだらエラーにする。
const layer = (name) => [`**/${name}`, `**/${name}/**`];
const forbid = (message, ...groups) => ({
  'no-restricted-imports': ['error', { patterns: [{ group: groups.flat(), message }] }],
});

const layerRules = [
  {
    // core は純粋な TypeScript。React・DOM・保存・ほかの層に依存しない
    files: ['src/core/**/*.{ts,tsx}'],
    languageOptions: { globals: { ...globals.es2023 } },
    rules: forbid(
      'core は他の層・React・保存・地図に依存できません',
      layer('infra'),
      layer('worker'),
      layer('app'),
      layer('ui'),
      layer('config'),
      ['react', 'react-dom', 'react/**', 'dexie', 'dexie/**', 'maplibre-gl', 'comlink'],
    ),
  },
  {
    files: ['src/infra/**/*.{ts,tsx}'],
    rules: forbid(
      'infra は core と config だけを使えます',
      layer('worker'),
      layer('app'),
      layer('ui'),
      ['react', 'react-dom'],
    ),
  },
  {
    // IndexedDB に書き込むのは worker(engine)だけ。使えるのは core と infra/db だけ
    files: ['src/worker/**/*.{ts,tsx}'],
    rules: forbid(
      'worker は core と infra/db だけを使えます',
      ['**/infra/*', '!**/infra/db', '!**/infra/db/**'],
      layer('app'),
      layer('ui'),
      ['react', 'react-dom'],
    ),
  },
  {
    files: ['src/app/**/*.{ts,tsx}'],
    rules: forbid('app は ui に依存できません', layer('ui')),
  },
  {
    // ui は保存データを liveQuery で読むだけ。worker は app 経由で呼ぶ
    files: ['src/ui/**/*.{ts,tsx}'],
    rules: forbid(
      'ui は worker を直接呼べず、infra は infra/db(読み取り)だけを使えます',
      layer('worker'),
      ['**/infra/*', '!**/infra/db', '!**/infra/db/**'],
    ),
  },
];

export default tseslint.config(
  { ignores: ['dist', 'dev-dist', 'coverage'] },
  {
    files: ['**/*.{ts,tsx,js}'],
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    languageOptions: { ecmaVersion: 2023, globals: { ...globals.browser } },
  },
  {
    files: ['src/**/*.tsx'],
    plugins: { 'react-hooks': reactHooks },
    rules: reactHooks.configs.recommended.rules,
  },
  {
    files: ['*.config.{js,ts}', 'scripts/**'],
    languageOptions: { globals: { ...globals.node } },
  },
  ...layerRules,
  prettier,
);
