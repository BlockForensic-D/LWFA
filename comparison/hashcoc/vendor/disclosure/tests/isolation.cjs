'use strict';
// Reuse the core's explicit SDK-isolation shim for in-memory contract tests.
require(require('node:path').join(require('../lib/core').ROOT, 'tests', 'sdk-isolation.cjs'));
