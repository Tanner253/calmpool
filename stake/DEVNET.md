# Calm staking on Solana devnet

The [public preview](https://www.calmpool.fun/stake) uses devnet assets. The [calculator](https://www.calmpool.fun/lock-calculator) uses hypothetical balances. No mainnet staking program is configured.

## December 21, 2026 · current 7, 14 and 30-day rehearsal

The [latest program upgrade](https://explorer.solana.com/tx/34i8iEZ9Kqav2pKG1KmUYnGragymrH49Qn1qLNHb6uSHfjZZLmt97SznwVoGYxSAULQz5XFiLhp95H5X9rYm5tuK?cluster=devnet) at slot 535632273 enforces a 30-day maximum for new locks and restricts initialization to the upgrade authority. All seven existing positions, the vault and the config matched byte for byte across the upgrade. The verified executable is 167,624 bytes with SHA-256 `5aaa55a867e9ac7e39e0e3cd6a70c363c9387b9e9215d30953a627b664c5f2a4`. The loader account’s remaining bytes are zero padding.

The browser ran against devnet with a separate test wallet. The [faucet](https://explorer.solana.com/tx/2u3geV7KLQKph6Y35XBmkyHn9NwYVYiU3HEAPCboZDHbpKfByYwJ9zvJviQgH3CS7wiirMkxubfHubpGNh9D9L9F?cluster=devnet) supplied 10,000 test $calm and 0.003 devnet SOL. An early withdrawal simulation returned `Locked` at slot 535632613. A [500,000-lamport deposit](https://explorer.solana.com/tx/5CyPBSE1VhHj5rgoee3ue8aEqw2Nv3r7B3TriRYJhyemQ6HrybYHV1r93LmB1LaHNmd8mQr2ktsRJwoRNsoownai?cluster=devnet) then split across 6,100 weighted tokens.

| Lock transaction | Test $calm | Weighted tokens | Reward in lamports | Unlock UTC | Devnet withdrawal |
| --- | ---: | ---: | ---: | --- | --- |
| [7 days](https://explorer.solana.com/tx/FF5VULbpGv2r2B9oaWZ3HmbYwcVha4Cg7wGAdkunxgg3rTEz5GvHjhxoPpHNkgFiEx4SiQsdjNWj6ardVv45Zom?cluster=devnet) | 100 | 100 | 8,196 | 2026-12-28 21:06:44 | Pending |
| [14 days](https://explorer.solana.com/tx/5VovvgwCbwQhFdZe23RwoCJZm1Lun6jZFNgkJsgStBSTv33MaUHtDtum7SetZSRi7hMpr9sCQ29kBkTppmCRGX3i?cluster=devnet) | 200 | 300 | 24,590 | 2027-01-04 21:06:48 | Pending |
| [30 days](https://explorer.solana.com/tx/oCzai7Jk6Fi6zAbpncTHt5NUPjytfRmizY6sw2h5L8f8JXrZtjaBHZng7e73MBr86HkUgs8sXUBQbwoXdFJCJh9?cluster=devnet) | 240 | 600 | 49,180 | 2027-01-20 21:06:52 | Pending |

The [14-day claim](https://explorer.solana.com/tx/65fYFe6Kw3xDp7Vmo3TumDK963my2Ms8oFPuuTnzUQUGL1rj14abrCkVoBsYVLGVBaKMULHPEnpamgtMuBvZMSyU?cluster=devnet) paid 24,590 lamports before a 5,000-lamport fee. The UI disabled a second claim. The wallet had 540 test $calm locked and 57,376 lamports outstanding. The vault and config agreed on 4,080 test $calm locked.

**Offline maturity replay.** Using finalized slot 535632787, LiteSVM rejected each withdrawal one second early, returned all 540 tokens, 57,376 outstanding lamports and 628,300 lamports of rent per position at the respective unlock times, and rejected duplicate withdrawals. Actual devnet withdrawals remain pending. Further reward deposits may change the amounts due.

## December 21, 2026 · earlier 7, 30 and 90-day rehearsal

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

### Tier change between rehearsals

The admin [changed the tier table](https://explorer.solana.com/tx/5qi2VsoL2SwrF5NMLADJCxxEvBVo2FBsPQNRx2bMwsGxiTwHpur6xH6ZqDXkgipi3SAuZYJ3mFYBEWLPxtKUR6e1?cluster=devnet) for new locks from 7, 30 and 90 days to 7, 14 and 30 days. The weights stay 1x, 1.5x and 2.5x. The six positions already open were byte for byte the same before and after, so the 30- and 90-day locks above keep their weight and unlock time. Show a position by its own `days`, `weight` and `unlock`, never by its tier number.

This table update used the existing executable. The later upgrade at slot 535632273 added the on-chain 30-day ceiling and initialization check.

## Verification and follow-up

Run the normal site and offline client tests with `npm test`. Set `CALM_X_URL=https://x.com/CalmPool` in the build environment to preserve the public social link. In WSL export `CALM_STAKE_OUT` to a separate build directory before running `bash stake/build.sh` and `bash stake/build.sh test`. Set `CALM_STAKE_V1_SO` to the saved pre-upgrade binary to include the two migration tests. The default tests never broadcast transactions.

Run `node tools/stake-readiness.mjs` for a read-only check of both network IDs, the mainnet mint, devnet program and accounts, funding coverage and finalized withdrawals for the **current** run. Exit code 1 indicates a failed check, 2 means withdrawal evidence is pending, and 0 means technical checks passed. Human review and owner approval remain mandatory. This command cannot launch staking.

Both browser runs have completed setup. Keep each ignored report in `data/site-devnet/` with its matching wallet in `keys/`. After each unlock, the following commands use Chrome and Playwright to **sign devnet withdrawals** for mature, unverified test positions only.

| Run | Command | Report | Wallet |
| --- | --- | --- | --- |
| Current | `node tools/stake-browser-devnet.mjs --withdraw-ready --current` | `stake-browser-report-current.json` | `stake-lab-current.devnet.json` |
| Earlier | `node tools/stake-browser-devnet.mjs --withdraw-ready` | `stake-browser-report.json` | `stake-lab.devnet.json` |

The runner checks token returns, vault debits, net rewards, fees, rent recovery, account closure and removal from the summary. Record finalized signatures in the matching table above. Only the earlier wallet has a reviewed withdrawal exception for the upgrade at slot 535632273. Stop for review on any other hash change, missing report or unresolved signature. Never replace a missing report with a new one for the same wallet.

Before considering mainnet, verify the outstanding withdrawals, review the on-chain code independently, confirm the mint, program authority, reward funding and disclosure plan, and obtain separate approval. There is no automatic creator-fee transfer, fixed payout or guaranteed rate.
