const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

const projectRoot = __dirname;
const monorepoRoot = path.resolve(projectRoot, '..');
const sharedRoot = path.resolve(monorepoRoot, 'shared');

/** @type {import('expo/metro-config').MetroConfig} */
const config = getDefaultConfig(projectRoot);

// Watch the sibling monorepo shared/ directory without crawling unrelated folders (backend/frontend).
config.projectRoot = projectRoot;
config.watchFolders = Array.from(
  new Set([...(config.watchFolders ?? []), sharedRoot])
);

// Allow shared/ modules (such as shared/validation importing 'zod') to resolve packages from mobile/node_modules.
config.resolver.nodeModulesPaths = Array.from(
  new Set([
    ...(config.resolver.nodeModulesPaths ?? []),
    path.resolve(projectRoot, 'node_modules'),
    path.resolve(monorepoRoot, 'node_modules'),
  ])
);

module.exports = config;
