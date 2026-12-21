// "Beat the AI": publish a round for /api/gt/challenge by hand, from the loop's latest finished cycle
// (loop/lib/challenge-round.mjs; the loop also publishes one after each activation).
//   node tools/challenge-data.mjs [--dry]
// Refuses while a cycle is running, or when the WebAssembly scorer and the loop's native calm-sim disagree.
process.env.EIDOS_CLUSTER ||= 'mainnet';
const { publishRound } = await import('../loop/lib/challenge-round.mjs');
try {
  await publishRound({ dry: process.argv.includes('--dry') });
} catch (e) {
  console.error(`challenge data: ${e.message}`);
  process.exit(1);
}
