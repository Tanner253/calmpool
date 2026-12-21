# calm on Edgenet: measured (Edgenet test cluster, not mainnet)

| purpose | size / 8,192 | CU used / limit | fee (lamports) | confirm ms | signatures | tx id |
|---|---|---|---|---|---|---|
| TEST mint: CreateAccountWithSeed + InitializeMint2 + ATA + MintTo 1B | 4160 (50.8%) | 17080 / 100000 | 5000 | 652 | ML-DSA-44 | ae9548bf40b391219f02972dfc6229f73e3335726fa62c9cef684fef5e38cdaf |
| InitPool TEST / Token-2022 wSOL, launch genome + cert, timelock 150 slots, ML-DSA creator (upgrade authority) and genome authority | 4305 (52.6%) | 49366 / 200000 | 5000 | 706 | ML-DSA-44 | 192c87b1bb0fc5757a85be989ba696ba4f6488f9092b4d65db7e5031ef7dceb0 |
| PqInit: commit WOTS+ key 0 hash | 3985 (48.6%) | 9305 / 50000 | 5000 | 717 | ML-DSA-44 | 31aa44cd84483130dcd64ed79b67db099a48becc76ce682ac8e584133108420f |
| AddLiquidity: wrap 10 SOL (Token-2022), 100M TEST, share account | 4325 (52.8%) | 59849 / 200000 | 5000 | 722 | ML-DSA-44 | 791dd78d7a00f49f12b5165d4511567ed0007b4b81e40edabfcf3939cc95f796 |
| Swap SOL to TEST (wrap, swap, unwrap), ML-DSA only | 4284 (52.3%) | 50687-50718 / 200000 | 5000 | 354 (median of 3: 364, 352, 354) | ML-DSA-44 | e2fd332519455d01bf49c03520ae027bef380a0621ad0e327101eb328a371b54 5e497469a576b24fb507647138bd11c5dc5f486e12f3043ed580fdee0c723134 59bacf8fbeac2053c19d3034ea09a13318f53349e15387c9287e3e938ed3c420 |
| Swap TEST to SOL (unwrap), ML-DSA only | 4217 (51.5%) | 41880-41911 / 200000 | 5000 | 627 (median of 3: 627, 349, 635) | ML-DSA-44 | 1988722f8092cd32cc28f1f85537342823c0a94d67eab508657df3843bd92c4c fb1b57de758874d2ca0a672de60fa2e03ea97487526e7e0f0bd61b106df3066f d0eb03cba475083b60c12bb0014efbf10024416a5a084c9322d32f7a802066ca |
| Tiny buy (0.001 SOL) in a calm market, before the proposal: the active rule's floor | 4284 (52.3%) | 50512 / 200000 | 5000 | 356 | ML-DSA-44 | a7c3da0ee73146b5bfa22213544e491f4a7824136e7e91ed691cd613cbfedd06 |
| PqWrite (all 2176 B of the WOTS+ signature) + Propose generation 1 (fee_min 1,100 → 2,200 ppm), one transaction | 6250 (76.3%) | 110672 / 1000000 | 5000 | 343 | ML-DSA-44 | 23b454c220d0bd8e3c5e9af725f174b1f5d82dcac65400293131a930affb4304 |
| Activate generation 1 after the 150-slot timelock | 3887 (47.4%) | 7120 / 50000 | 5000 | 352 | ML-DSA-44 | b8fe0eb5b404d8b10eda52edc35ad1d6c08eb0d84043a7704304d74f363934b6 |
| Tiny buy (0.001 SOL) in a calm market, after activation: the new rule's floor | 4284 (52.3%) | 50409 / 200000 | 5000 | 345 | ML-DSA-44 | 3c64b32666eaf001eb538469d86aa3793e99bce0a6b5feec3857b131018db2d6 |
| Propose with key 1's WOTS+ signature, one byte flipped → {"InstructionError":["1",{"Custom":"6010"}]} | 6250 (76.3%) | 103148 / 1000000 | 5000 | 360 | ML-DSA-44 | f99d88600364b461520263abb8bbe36b90e8e9c93ee71262969c001d1fb642bf |
| Propose with spent key 0 (its landed signature replayed) → {"InstructionError":["1",{"Custom":"6010"}]} | 6250 (76.3%) | 103148 / 1000000 | 5000 | 630 | ML-DSA-44 | f3ba5f53ef287fd1295e43f2ca46a852184bc9a39f7107b22503c0c19b6c5672 |
| Transfer 0.001 SOL signed by the same ML-DSA key without the address context → SignatureFailure (cluster signature check); never landed | 3898 (47.6%) | - / 10000 | - | - | - | cc22346a5ab0d4fe15ab03120673240129ec71572b9c41f9f0b63a43a2a65558 |
| Cancel on the pool signed by a different ML-DSA key → {"InstructionError":["0",{"Custom":"6002"}]} | 3887 (47.4%) | 2411 / 50000 | 5000 | 343 | ML-DSA-44 | 3c50aff1af3159d71578a0f93f94f29dd4a929cc23ef581103233ed3961d1acb |
| Swap from the main key's TEST account, signed by a different ML-DSA key → {"InstructionError":["1",{"Custom":"4"}]} | 4209 (51.4%) | 24502 / 200000 | 5000 | 618 | ML-DSA-44 | 921f0349f631ec0cc0161c92347728cd9e7a5a546f3b5f0df3b733ea62f32c2b |
