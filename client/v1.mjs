// Version 1: the fee rule each network's pool opens with (0.11% when calm, up to 10% in a panic), 80 bytes
// in hex, and its certificate under proofs/. Mainnet launches on its own rule, found by a fresh search
// on a shallow seed pool (launch/RULE.md), certified in Certs/Mainnet/Gen0000.lean. Devnet and the local
// tests keep the rehearsal rule their pools opened with, Certs/Gen0000.lean, whose hash is on devnet.
export const SEEDS = Object.freeze({
  mainnet: Object.freeze({ hex: '4547013b4c040000a0860100bc00000011000000bc01000023010000501a0000f1010000621b000054030000a08601000c00000063000000ae02000095000000e704000013010000db140000b3000000', cert: 'Certs/Mainnet/Gen0000.lean' }),
  devnet: Object.freeze({ hex: '4547010b31040000a08601006f010000300000007b0200007b000000c60a0000aa0100003e2e0000dc060000a086010002000000820000002100000060010000ad000000690300001b09000038030000', cert: 'Certs/Gen0000.lean' }),
});
/** The seed of a network: mainnet's own, else the rehearsal rule (devnet, local). */
export const seedOf = (cluster) => (cluster === 'mainnet' ? SEEDS.mainnet : SEEDS.devnet);
/** Devnet's version 1 (and the local tests'). Mainnet's is SEEDS.mainnet.hex. */
export const V1_HEX = SEEDS.devnet.hex;
