const { defineConfig } = require('vitest/config');

module.exports = defineConfig({
  test: {
    include: ['tests/**/*.test.{js,ts,tsx}'],
    environment: 'node',
  },
});
