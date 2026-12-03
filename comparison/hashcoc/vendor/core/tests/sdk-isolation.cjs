'use strict';
// Explicit business-logic isolation. Does not validate the Fabric SDK or network.
const Module = require('node:module');
const originalLoad = Module._load;
const annotation = () => () => undefined;
class Contract {
  constructor(name) { this.name = name; }
  getName() { return this.name; }
}
process.env.LWFA_TEST_MODE = 'SDK_ISOLATION';
process.emitWarning('SDK_ISOLATION: local business-logic tests; no SDK or network validation.');
Module._load = function load(request, parent, isMain) {
  if (request === 'fabric-contract-api') {
    return { Contract, Transaction: annotation, Param: annotation, Returns: annotation };
  }
  return originalLoad.call(this, request, parent, isMain);
};
