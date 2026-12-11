const preset = require('jest-expo/jest-preset');

// satellite.js is ESM only and its export map has no require condition, so
// it is transformed like the React Native packages and resolved by file.
module.exports = {
  preset: 'jest-expo',
  testPathIgnorePatterns: ['/node_modules/', '/android/', '/ios/'],
  transformIgnorePatterns: preset.transformIgnorePatterns.map((pattern) =>
    pattern.replace('/node_modules/(?!(', '/node_modules/(?!(satellite\\.js|'),
  ),
  moduleNameMapper: {
    '^satellite\\.js$': '<rootDir>/node_modules/satellite.js/dist/index.js',
  },
};
