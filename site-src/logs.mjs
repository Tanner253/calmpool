// Log lines a given program emitted itself. Any program can print "calm:add ...", so the page counts
// a line only when the runtime's invoke stack shows the calm program is the one running.
export function ownLogs(logs, programId) {
  const stack = [];
  const out = [];
  for (const l of logs || []) {
    let m;
    if ((m = l.match(/^Program (\w+) invoke \[\d+\]$/))) stack.push(m[1]);
    else if (/^Program \w+ (success|failed)/.test(l)) stack.pop();
    else if (stack.at(-1) === programId && l.startsWith('Program log: ')) out.push(l.slice(13));
  }
  return out;
}
