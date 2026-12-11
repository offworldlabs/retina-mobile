const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

// satellite.js re-exports a WASM bulk module the app never uses. Its Node-only
// glue cannot be bundled, so the two WASM runtime entries resolve to nothing.
const unusedWasmEntries = new Set(['#wasm-single-thread', '#wasm-multi-thread']);
const resolveRequest = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (unusedWasmEntries.has(moduleName) && context.originModulePath.includes('/satellite.js/')) {
    return { type: 'empty' };
  }
  return resolveRequest
    ? resolveRequest(context, moduleName, platform)
    : context.resolveRequest(context, moduleName, platform);
};

module.exports = config;
