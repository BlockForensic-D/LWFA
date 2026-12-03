'use strict';
// Loads the frozen PCC kit v0.8.1 and the researcher's HASH_COC_REFERENCE_1 (unmodified) and replays
// the recorded Org3 snapshots. Nothing here writes to the kit, the comparator or the campaign.
const fs = require('node:fs'), path = require('node:path');
const {readJson, canonSha} = require('./common');

let loaded = null;
function load(KIT, HC) {
  if (loaded) {
    if (loaded.KIT !== KIT || loaded.HC !== HC) throw new Error('KIT_ALREADY_LOADED_FROM_OTHER_PATH');
    return loaded;
  }
  // Kit modules first: disclosure/lib/core resolves LWFA_CORE_ROOT once, at load time.
  process.env.LWFA_CORE_ROOT = path.join(KIT, 'adapter/vendor/lwfa-v0.5.1');
  const core = require(path.join(KIT, 'disclosure/lib/core'));
  const Hist = core.req('client/history'), io = core.req('client/io'), P = core.req('client/package');
  const deployment = core.req('chaincode/profiles.json').deployment;
  const Creators = require(path.join(KIT, 'disclosure/lib/creators'));
  const CP = require(path.join(KIT, 'disclosure/lib/checkpoint'));
  const {assessResearchPackage} = require(path.join(KIT, 'disclosure/lib/assurance'));
  const REF = require(path.join(KIT, 'adapter/reference/verifier'));
  // HC lib/core points its own copies at HC vendor/core (byte-identical to the kit; enforced by the source lock).
  // HC may be null for maintainer tools that need only the kit.
  const assessHashCoC = HC ? require(path.join(HC, 'lib/baseline')).assessHashCoC : null;
  process.env.LWFA_CORE_ROOT = path.join(KIT, 'adapter/vendor/lwfa-v0.5.1');
  loaded = {KIT, HC, Hist, m: io.m, P, deployment, Creators, CP, assessResearchPackage, REF, assessHashCoC};
  return loaded;
}

function network(CAMP) {
  const n = readJson(path.join(CAMP, 'network-binding.json'));
  const namespace = n.receipt?.chaincode, channel = n.receipt?.channel;
  if (!namespace || !channel) throw new Error('CAPTURE_NETWORK_BINDING_REQUIRED');
  return {namespace, channel};
}

// Same acceptance checks as the HashCoC loader (lib/campaign.js createLoader), using the kit modules.
function readSnapshot(K, CAMP, net, snapshotPath, caseID) {
  const dir = path.join(CAMP, snapshotPath);
  const expected = readJson(path.join(dir, 'expected-checkpoint.json'));
  const end = BigInt(expected.blockNumber);
  if (end < 0n || end >= 4096n) throw new Error('REPLAY_BLOCK_LIMIT_4096');
  const files = fs.readdirSync(dir).filter(f => /^block-\d+\.pb$/.test(f));
  if (files.length !== Number(end) + 1) throw new Error('SNAPSHOT_BLOCK_COUNT_MISMATCH ' + snapshotPath);
  if (expected.channelID !== net.channel) throw new Error('CHANNEL_MISMATCH ' + snapshotPath);
  const blocks = Array.from({length: Number(end) + 1}, (_, i) => fs.readFileSync(path.join(dir, `block-${i}.pb`)));
  const replay = () => ({snapshot: K.Hist.replay(blocks, net.channel, net.namespace, caseID),
    identities: K.Creators.identities(blocks, net.channel, K.deployment.roleAttribute)});
  const first = replay();
  K.CP.validateCheckpoint(first.snapshot, expected, net.channel);
  K.CP.validateSummary(readJson(path.join(dir, 'summary.json')), expected);
  const acquisition = readJson(path.join(dir, 'acquisition.json'));
  if (acquisition.mode !== 'TLS_AUTHENTICATED_ORG3_PEER' || acquisition.reader?.mspID !== 'Org3MSP' ||
    canonSha(acquisition.checkpoint) !== canonSha(K.CP.checkpointPart(expected))) throw new Error('CAPTURE_ACQUISITION_BINDING_MISMATCH ' + snapshotPath);
  const cp = {channelID: expected.channelID, blockNumber: expected.blockNumber, blockHeaderHash: expected.blockHeaderHash};
  return {snapshotPath, caseID, expected, cp, blockCount: blocks.length, blocks, replay, ...first};
}

// Semantic projection of one replay-plus-identity result, used to prove that every timed replay
// produced the same history and creators as the preflight replay (not only the same record count).
function projectReplay(K, r) {
  const s = r.snapshot;
  const records = [...s.records.entries()].map(([id, e]) => [id, canonSha(e)]).sort((a, b) => a[0] < b[0] ? -1 : 1);
  const births = [...s.births.entries()].map(([id, b]) => [id, canonSha(b)]).sort((a, b) => a[0] < b[0] ? -1 : 1);
  const identities = [...r.identities.entries()].map(([tx, v]) => [tx, canonSha(v)]).sort((a, b) => a[0] < b[0] ? -1 : 1);
  return {headers: s.headers.map(h => [String(h.number), h.hash]), records, births, identities};
}

module.exports = {load, network, readSnapshot, projectReplay};
