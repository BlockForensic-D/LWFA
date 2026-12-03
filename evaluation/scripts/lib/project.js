'use strict';
// FIX-06 semantic projection. The signature of every timed call is the SHA-256 of this projection
// and must equal the preflight signature. The projection keeps the whole profile output except the
// fields listed here, which are non-semantic for the comparison (executable/material byte buffers
// that the core verifier keeps in memory for a later procedure rerun). Nothing that could hide a
// change of scope (required records, refs, statuses, reasons, flags, creator/authority scope) is removed.
const {canonValue, canonSha} = require('./common');

const EXCLUDED_FIELDS = {
  T0: [],
  T1: ['blobBytes', 'toolBytes'],
  HB: [],
  T2: ['blobBytes', 'toolBytes'],
  T3: []
};

function projectAssessment(result, profile) {
  if (!(profile in EXCLUDED_FIELDS)) throw new Error('PROJECT_UNKNOWN_PROFILE ' + profile);
  const o = {...result};
  for (const k of EXCLUDED_FIELDS[profile]) delete o[k];
  return canonValue(o);
}
const signature = (result, profile) => canonSha(projectAssessment(result, profile));

module.exports = {EXCLUDED_FIELDS, projectAssessment, signature};
