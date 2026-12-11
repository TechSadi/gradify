// eslint-disable-next-line @typescript-eslint/no-require-imports
const nodeExternals = require('webpack-node-externals');

// @gradify/shared ships TypeScript source, so it is bundled into dist/main.js.
// Every other dependency is loaded from node_modules.
module.exports = (options) => ({
  ...options,
  devtool: 'source-map',
  externals: [nodeExternals({ allowlist: ['@gradify/shared'] })],
});
