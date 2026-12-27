// eslint-disable-next-line @typescript-eslint/no-require-imports -- Metro loads this CommonJS configuration directly.
const { getDefaultConfig } = require("expo/metro-config");

// TypeScript is compiled with NodeNext throughout the monorepo. Source imports
// retain the .js suffix for emitted Node modules; Metro consumes the .ts/.tsx
// source instead. Try the real explicit file first and only fall back for
// relative .js imports, preserving package and platform resolution.
const config = getDefaultConfig(__dirname);
config.resolver.resolveRequest = (context, name, platform) => {
  try {
    return context.resolveRequest(context, name, platform);
  } catch (error) {
    if (!name.startsWith(".") || !name.endsWith(".js")) throw error;
    return context.resolveRequest(context, name.slice(0, -3), platform);
  }
};
module.exports = config;
