# Calm staking on Solana devnet

The [unlisted preview](https://www.calmpool.fun/stake) uses devnet assets. The [calculator](https://www.calmpool.fun/lock-calculator) uses hypothetical balances. No mainnet staking program is configured.

## December 21, 2026 test record

The [program upgrade](https://explorer.solana.com/tx/5WUwWEPFBxQ5J6wu8tP1ctj9sbNJR4q63nNSn4wZiVnZ73LmDe6mKGyS8HBv39zVuWmkGSpr9kvc2gYEFFqi7Yp5?cluster=devnet) finalized at slot 535611935. The 165,808-byte deployed executable matched the release file byte for byte. SHA-256 was `06dfd72860b41f8943a2d7f1b76a34ba1400ca59222dda88446b921d95268bcb`. Before opening any new positions we compared the config and all three existing positions. Their contents and balances were identical before and after the upgrade.

The original program rounded rewards before taking the difference between two accumulator values. In a staggered-entry case with 1,600,000,000 lamports funded it allocated one lamport too many. New positions store the entry accumulator in the tagged debt field. The program rounds the lifetime difference and deducts claims. It still reads older positions and limits payment to the remaining funded balance. Never roll back to the original binary with tagged positions open.

The browser used a dedicated Wallet Standard test signer against the locally served site and real devnet. [The faucet](https://explorer.solana.com/tx/vKpZdnrbJfu8kFJihV2sPy1oZQhU1ah4j3chvRnVoYnTr6hGmig264yuCYhoE2pTjX7gfdsuruzpNaf9VVHo6oz?cluster=devnet) supplied 10,000 test tokens and 0.01 devnet SOL. All six test transactions and the program upgrade finalized successfully. The test did not use a personal wallet or a third-party wallet extension.

| Lock transaction | Test $calm | Weighted tokens | Share of this deposit | Unlock UTC | Devnet withdrawal |
| --- | ---: | ---: | ---: | --- | --- |
| [7 days](https://explorer.solana.com/tx/5JBAdukFtptftjB8HaS52H23tTbbgAHQMSuAA2futA4ZpyEdSwYwMa2HcVVP5rgMJJnfZrA5937kQAm5NEuN6UqA?cluster=devnet) | 100 | 100 | 0.0001 SOL | 2026-12-28 19:45:11 | Pending |
| [30 days](https://explorer.solana.com/tx/mmN1NdrwPp8GeeJHVQJzKxQq5YFJnj7adJsjca7QjSMPwAb74r3rvr94wTsGPC6ZGpezQWoseMLpB8AG9CfbM1k?cluster=devnet) | 200 | 300 | 0.0003 SOL | 2027-01-20 19:45:15 | Pending |
| [90 days](https://explorer.solana.com/tx/4vMgWKAdLhZKe2zmx9mwHueQr4bfXeZ4rEHAxtUsYFo86VwA1ALL1GWMeoxZ3aQpY3FonSzzWG9N9C4tMYYQHh2Z?cluster=devnet) | 240 | 600 | 0.0006 SOL | 2027-03-21 19:45:20 | Pending |

- The program rejected an early withdrawal in devnet simulation. No early withdrawal was broadcast.
- The test runner [funded 0.0036 devnet SOL](https://explorer.solana.com/tx/5t2xLkwXyCB6CQBQSf8A2bVhqcAG2YvjfLe34AosymVGU5fPxE8KMvUD7T5A1YbdUz1rR7t9YKcovErhs2G5sXqy?cluster=devnet) across 3,600 weighted tokens, including 2,600 from earlier locks. The [30-day claim](https://explorer.solana.com/tx/2o7ETLWPW8bTk4xmzQ3yVddKuQkmZTwrjUk5bnf2VMoNegVNhDAir9Xy2QTeZnEwqGDE28DZoGb8KK6BC655Vh7s?cluster=devnet) paid 300,000 lamports before a 5,000 lamport transaction fee. A second claim was disabled. The wallet retained 540 locked tokens and 0.0007 devnet SOL claimable. The vault and config both showed 2,540 locked tokens across six positions.
- The published site was checked read-only against the same wallet after deployment. The API reported the expected rewards, a private uncached wallet response and no mainnet staking deployment. Desktop and narrow layouts, a declined wallet request, and the review flow were checked. No test private key was shared with the public site.
- In a separate offline LiteSVM replay we loaded the eight public accounts from finalized slot 535612600. With funding held constant all three withdrawals failed one second early, succeeded at the exact on-chain timestamps and failed on repeat. The wallet recovered 540 tokens, 700,000 outstanding lamports and 628,300 lamports of rent per position, less transaction fees. The previously paid claim did not pay again. These results cover simulated maturity only.

## Lock lengths since December 21, 2026: 7, 14 and 30 days

The admin [changed the tier table](https://explorer.solana.com/tx/5qi2VsoL2SwrF5NMLADJCxxEvBVo2FBsPQNRx2bMwsGxiTwHpur6xH6ZqDXkgipi3SAuZYJ3mFYBEWLPxtKUR6e1?cluster=devnet) for new locks from 7, 30 and 90 days to 7, 14 and 30 days. The weights stay 1x, 1.5x and 2.5x. The six positions already open were byte for byte the same before and after, so the 30- and 90-day locks above keep their weight and unlock time. Show a position by its own `days`, `weight` and `unlock`, never by its tier number.

The program was not redeployed. The source is ahead of the devnet binary in two ways: `set_tiers` refuses more than 30 days, and only the upgrade authority can call `initialize`. Until an approved upgrade, the devnet binary still accepts up to 3,650 days from the admin. Build with `CALM_STAKE_OUT` set to another folder unless the build is meant to be deployed.

## Verification and follow-up

Run the normal site and offline client tests with `npm test`. Set `CALM_X_URL=https://x.com/CalmPool` in the build environment to preserve the public social link. In WSL run `bash stake/build.sh` then `bash stake/build.sh test`. Set `CALM_STAKE_V1_SO` to the saved pre-upgrade binary to include the two migration tests. The default tests never broadcast transactions.

The opt-in Chrome test uses Playwright and the local, ignored devnet wallet and report. Preserve both `keys/stake-lab.devnet.json` and `data/site-devnet/stake-browser-report.json`. The runner checks the cluster, deployed code, wallet, test mint, exact requested instructions and receipts. The setup mode `--run` has already completed. It is separate from the ordinary test suite.

After each unlock, use `node tools/stake-browser-devnet.mjs --withdraw-ready` only for this authorized devnet run. It skips immature or already verified positions. It verifies each token return, vault debit, net reward, fee, rent recovery, account closure and disappearance from the summary. Record the finalized signatures above. A changed hash, missing report or unresolved signature requires review before retrying. Never replace a missing report with a new one for the same wallet.

Before considering mainnet, verify the outstanding withdrawals, review the on-chain code independently, confirm the mint, program authority, reward funding and disclosure plan, and obtain separate approval. There is no automatic creator-fee transfer, fixed payout or guaranteed rate.
