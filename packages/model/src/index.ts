// @beanz/model: grind-setting prediction (pure TypeScript, no runtime dependencies).
//
// Default API (v1.1, any machine): predict, learnMachine, parseLearnedParams, ...
// The faithful port of legacy/src/dialin.js stays exported at the top level (as in
// Phase 0, used by the e2e direction tests) and as the `legacy` namespace.
export * from './dialin';
export * as legacy from './dialin';
export * from './machine-adapter';
export * from './scale';
export * from './feedback';
export * from './bean-prior';
export * from './engine';
export * from './extraction';
