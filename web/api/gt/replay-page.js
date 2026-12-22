import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);
var E=1n<<64n;var P=Object.freeze({1:"4547013b4c040000a0860100bc00000011000000bc01000023010000501a0000f1010000621b000054030000a08601000c00000063000000ae02000095000000e704000013010000db140000b3000000",2:"4547010d880300000d7f01007500000008000000dd010000970000003d1d0000f60100003d1d000054030000097f01001300000044000000b1020000ab000000d5060000bb000000931a000068010000",3:"45470101ac040000ce8201008d0000000f000000e3010000b900000025160000980200002516000059050000bd5f01000b00000055000000c30200001f010000ff0e0000d50000000c15000060000000",4:"4547010838020000a08601007f000000060000008d0200007b00000029260000460200002926000039060000a08601000900000071000000990200007f000000400d0000c0000000321e00008f020000"});var M="123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";function u(n){if(typeof n!="string"||!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(n))return!1;let e=[];for(let r of n){let t=M.indexOf(r);for(let o=0;o<e.length;o++)t+=e[o]*58,e[o]=t&255,t>>=8;for(;t;)e.push(t&255),t>>=8}return e.length+n.match(/^1*/)[0].length===32}var x={replay:{card:"",title:"fee replay:  on calm's fee rule",alt:"calm's fee replay: a coin's pumpswap trades put through calm's fee rule, drawn as a river"},sandwich:{card:"&amp;of=sandwich",title:"sandwich check:  on pumpswap",alt:"calm's sandwich check: the most a bot could take from a buy on pumpswap, drawn as a sandwich",size:[["og:image:height","630"]]},bag:{card:"&amp;of=bag",title:"bag check:  on pumpswap",alt:"calm's bag check: what the pool would pay for a bag of a coin, against what the screen says, drawn as a sack to scale"}};function p(n,e="replay"){let r=/<meta property="og:image" content="(https:\/\/[a-z0-9.-]+)\//.exec(n)?.[1];if(!r)throw new Error(`${e}.html has no og:image`);let t=x[e],o=`${r}/api/gt/replay-card?mint=\0${t.card}`;for(let[a,s]of[["og:image",o],["twitter:image",o],["og:url",`${r}/${e}/\0`],["og:title",t.title],["twitter:title",t.title],["og:image:alt",t.alt],...t.size||[]]){let l=new RegExp(`(<meta (?:property|name)="${a}" content=")[^"]*(">)`,"g");if(n.match(l)?.length!==1)throw new Error(`${e}.html should have one ${a}`);n=n.replace(l,(h,f,c)=>f+s+c)}let i=n.split(/([\0\x01])/);return a=>i.map(s=>s==="\0"?a:s===""?`${a.slice(0,4)}\u2026${a.slice(-4)}`:s).join("")}var v={replay:p(`<!doctype html>
<html lang="en" data-mood="calm">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>fee replay \xB7 calm</title>
<meta name="description" content="paste any pump.fun coin and watch its latest pumpswap trades go through calm's fee rule: how many would have paid a lower fee, and what set the highest one off. no wallet.">
<meta property="og:title" content="fee replay \xB7 calm">
<meta property="og:description" content="paste any pump.fun coin and watch its latest pumpswap trades go through calm's fee rule: how many would have paid a lower fee, and what set the highest one off. no wallet.">
<meta name="twitter:description" content="paste any pump.fun coin and watch its latest pumpswap trades go through calm's fee rule: how many would have paid a lower fee, and what set the highest one off. no wallet.">
<meta property="og:image" content="https://calmpool.fun/assets/replay-og.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="675">
<meta property="og:image:alt" content="real pumpswap trades replayed through calm's fee rule, drawn as a river">
<meta property="og:url" content="https://calmpool.fun/replay">
<meta name="twitter:title" content="fee replay \xB7 calm">
<meta name="twitter:image" content="https://calmpool.fun/assets/replay-og.png">
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#050d14">
<link rel="icon" href="/assets/mark.svg" type="image/svg+xml">
<link rel="preload" href="/assets/fonts/inter-latin-wght-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/assets/calm.css">
<link rel="stylesheet" href="/assets/shadow.css">
<link rel="stylesheet" href="/assets/coin-box.css">
<link rel="stylesheet" href="/assets/replay.css">
</head>
<body>
<a class="skip" href="#main">skip to content</a>
<div class="launch-bar" id="launch-bar"><div class="lb-in"><span class="lb-live"><i aria-hidden="true"></i>$calm is live</span><span class="lb-ca"><span class="k">ca</span><code class="lb-v" data-ca-full>5jC1ALpUDKvQpSBUPS273v3YdSsGzduc8Fw3xjYUpump</code><button type="button" class="chip lb-copy" data-copy-ca aria-label="copy the contract address">copy</button></span><a class="lb-buy" href="/trade#swap">buy here \u2192</a><a class="lb-view" href="https://pump.fun/coin/5jC1ALpUDKvQpSBUPS273v3YdSsGzduc8Fw3xjYUpump" target="_blank" rel="noopener">view on pump.fun \u2197</a></div><p class="lb-demo" data-demo-label hidden>the market on this site is a replay of real $pnut trades, not calm's. calm's pool opens shortly; the live market replaces this replay.</p></div>
<header class="top">
  <div class="top-in">
    <a class="brand" href="/" aria-label="calm home"><svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="48"/><path d="M10 62 L90 62"/></svg><span>calm</span></a>
    <!-- nav --><nav class="nav-main" id="nav-main" aria-label="pages"><a href="/">home</a><a href="/how">how</a><a href="/trade">trade</a><a href="/#liquidity">earn</a><span class="nav-g" data-nav-group data-stake-preview><a href="/stake">staking</a><i class="net-tag">devnet</i><button type="button" class="nav-more" aria-expanded="false" aria-controls="nav-sub-stake" aria-label="more staking pages"><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5"/></svg></button><span class="nav-sub glass" id="nav-sub-stake" hidden><a href="/holders"><b>holder desk</b><span>check a balance, plan a split</span></a><a href="/unlocks"><b>unlocks<i class="net-tag">devnet</i></b><span>track test locks</span></a><a href="/lock-calculator"><b>lock calculator</b><span>a simulation, no wallet</span></a></span></span><a href="/arena">beat the ai</a><span class="nav-g" data-nav-group><a href="/replay" aria-current="location">tools</a><button type="button" class="nav-more" aria-expanded="false" aria-controls="nav-sub-tools" aria-label="more tools pages"><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5"/></svg></button><span class="nav-sub glass" id="nav-sub-tools" hidden><a href="/replay" aria-current="page"><b>fee replay</b><span>any pump.fun coin, on calm\u2019s fee</span></a><a href="/sandwich"><b>sandwich check</b><span>what a bot could take from a buy</span></a><a href="/bag"><b>bag check</b><span>what the pool would really pay you</span></a><a href="/quantum"><b>quantum check</b><span>any swap, with ml-dsa-44</span></a></span></span><a href="/proof">proof</a></nav><!-- /nav -->
    <div class="top-r">
      <span class="demo-wrap" data-demo-label hidden><button type="button" class="pill demo" id="demo-pill" aria-expanded="false" aria-controls="demo-tip"><i aria-hidden="true"></i>demo data</button><span class="tip glass" id="demo-tip" role="note" hidden></span></span>
      <a class="x-top" href="https://x.com/CalmPool" target="_blank" rel="noopener" aria-label="calm on x, @CalmPool" title="@calmpool on x"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M17.75 3h3.07l-6.7 7.66L22 21h-6.17l-4.83-6.32L5.47 21H2.4l7.17-8.2L2 3h6.33l4.37 5.78zm-1.08 16.18h1.7L7.4 4.73H5.58z"/></svg></a>
      <a class="btn sm primary" href="/trade#swap">buy $calm</a>
      <button type="button" class="menu-b" id="menu-b" aria-expanded="false" aria-controls="menu" aria-haspopup="dialog" aria-label="menu"><i aria-hidden="true"></i>menu</button>
    </div>
  </div>
</header>
<!-- menu --><dialog class="menu" id="menu" aria-labelledby="menu-h"><div class="mn-in">
  <div class="mn-top"><p class="mn-h" id="menu-h">where do you want to go?</p><button type="button" class="x" id="menu-x" aria-label="close the menu">\xD7</button></div>
  <ul class="mn-choices"><li><a class="mn-go" href="/how"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 13c1.5-3.4 3-3.4 4.5 0s3 3.4 4.5 0 3-3.4 4.5 0 3 3.4 4.5 0"/></svg><span class="mn-t">see how it works</span><span class="mn-d">what the fee does, in plain words.</span></a></li><li><a class="mn-go" href="/trade#swap"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 9h14l-3.5-3.5M19 15H5l3.5 3.5"/></svg><span class="mn-t">trade</span><i class="mn-tag" data-net="mainnet" hidden>real sol</i><span class="mn-d">swap sol and $calm in the calm pool.</span></a></li><li><a class="mn-go" href="/#liquidity"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.8c3.7 4.3 5.6 7.2 5.6 9.9a5.6 5.6 0 0 1-11.2 0C6.4 11 8.3 8.1 12 3.8z"/></svg><span class="mn-t">earn fees from the pool</span><i class="mn-tag" data-net="mainnet" hidden>real sol</i><span class="mn-d">add sol and $calm. share the fees, and the price risk.</span></a></li><li><a class="mn-go" href="/arena"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4.5V19.5H20.5M7 15.5c5.5 0 5.5-9 12.5-9.5"/></svg><span class="mn-t">beat the ai</span><i class="mn-tag free">free</i><span class="mn-d">draw a fee curve and get a score. no wallet needed.</span></a></li></ul>
  <nav class="mn-all" aria-label="all pages"><p class="mn-k">all pages</p><ul><li><a href="/">home</a></li><li><a href="/how">how it works</a></li><li><a href="/trade">trade</a></li><li><a href="/#liquidity">earn</a></li><li class="mn-g" data-stake-preview><a href="/stake">staking</a><i class="net-tag">devnet</i><ul><li><a href="/holders">holder desk</a></li><li><a href="/unlocks">unlocks</a><i class="net-tag">devnet</i></li><li><a href="/lock-calculator">lock calculator</a></li></ul></li><li><a href="/arena">beat the ai</a></li><li><a href="/replay" aria-current="page">fee replay</a></li><li><a href="/sandwich">sandwich check</a></li><li><a href="/bag">bag check</a></li><li><a href="/quantum">quantum check</a></li><li><a href="/proof">proof</a></li></ul></nav>
</div></dialog><!-- /menu -->

<main id="main" class="wrap page rp">
  <section id="fee-replay" aria-labelledby="rp-title">
    <p class="eyebrow"><span class="live-dot" aria-hidden="true"></span>fee replay</p>
    <h1 id="rp-title">what would <em>calm</em> have charged?</h1>
    <p class="lead">paste any pump.fun coin. its latest real pumpswap trades go through calm's fee rule.</p>

    <form id="rp-form" class="glass rp-ask" autocomplete="off" novalidate>
      <canvas id="rp-water" class="rp-water" aria-hidden="true"></canvas>
      <label for="rp-input">coin address or pump.fun link</label>
      <div class="rp-field">
        <input id="rp-input" type="text" inputmode="text" placeholder="paste it here" aria-describedby="rp-msg" maxlength="600" spellcheck="false" autocorrect="off" autocapitalize="none" enterkeyhint="go">
        <button class="btn primary" id="rp-go" type="submit">replay</button>
      </div>
      <div class="rp-under">
        <p class="rp-msg" id="rp-msg" role="status" data-kind="tip"><span>it starts by itself. no wallet, read only.</span></p>
        <div class="rp-try" id="rp-try" role="group" aria-label="coins to try"><span>or try</span></div>
      </div>
    </form>

    <article class="glass shadow rp-res wait" id="rp-res" aria-labelledby="rp-coin" aria-busy="true" data-tone="calm">
      <div class="rp-first">
        <header class="rp-id"><h2 id="rp-coin" dir="auto">$calm</h2><p><bdi id="rp-name">calm pool</bdi> <a id="rp-ex" href="https://explorer.solana.com/address/5jC1ALpUDKvQpSBUPS273v3YdSsGzduc8Fw3xjYUpump" target="_blank" rel="noopener">5jC1\u2026pump \u2197<span class="rp-sr"> on the solana explorer</span></a></p></header>
        <div class="rp-share"><button type="button" class="btn glass sm" id="rp-link" disabled>copy link</button><button type="button" class="btn glass sm" id="rp-image" disabled>save image</button></div>
        <div class="rp-big">
          <p class="rp-line"><b id="rp-n">\xB7</b> <span id="rp-of">of its latest trades</span></p>
          <p class="rp-verdict" id="rp-verdict">replaying\u2026</p>
          <div class="rp-split" id="rp-split" aria-hidden="true"><i></i><i></i><i></i></div>
          <p class="rp-rest" id="rp-rest">reading the trades\u2026</p>
        </div>
        <dl class="rp-facts">
          <div class="rp-med"><dt>median fee</dt>
            <dd><span>calm's rule</span><b id="rp-calm">\xB7</b><i><b id="rp-calm-b"></b></i></dd>
            <dd class="p"><span id="rp-pump-k">pumpswap charged</span><b id="rp-pump">\xB7</b><i><b id="rp-pump-b"></b></i></dd>
            <dd class="rp-sub" id="rp-gap">&nbsp;</dd></div>
          <div class="rp-top"><dt>highest fee the rule reached</dt><dd id="rp-top">\xB7</dd><dd class="rp-sub" id="rp-why">&nbsp;</dd></div>
        </dl>
      </div>
      <ul class="rp-meta" aria-label="what this covers"><li id="rp-window">reading\u2026</li><li id="rp-rule">calm's live rule</li><li><b>a what-if, not income</b></li><li><a id="rp-sand" href="/sandwich">check a buy on this coin for sandwich bots \u2192</a></li><li><a id="rp-bag" href="/bag">what a whole bag of it would really pay \u2192</a></li><li class="old" id="rp-old" hidden>an older copy: the chain is slow just now</li></ul>
      <div class="sh-body">
        <div class="sh-stage">
          <canvas id="sh-river" role="img" aria-label="reading the trades"></canvas>
          <div class="sh-state" id="sh-state" role="status"><i class="sh-wait" aria-hidden="true"></i><span>reading the trades\u2026</span></div>
        </div>
        <div class="sh-scrub"><canvas id="sh-strip" aria-hidden="true"></canvas><input type="range" id="sh-range" min="0" max="1" value="0" step="1" aria-label="trade on the tape" disabled></div>
        <div class="sh-bar">
          <button type="button" class="btn sm primary" id="sh-play" disabled>play the tape</button>
          <button type="button" class="chip" id="sh-storm" disabled>the storm</button>
          <button type="button" class="chip" id="sh-last" disabled>latest trade</button>
          <ul class="sh-key" aria-label="how to read it"><li><i class="kb" aria-hidden="true"></i>buy</li><li><i class="ks" aria-hidden="true"></i>sell</li><li><i class="kc" aria-hidden="true"></i>calm's rule</li><li><i class="kp" aria-hidden="true"></i>pumpswap</li></ul>
        </div>
        <aside class="sh-card" id="sh-card" aria-label="the trade in hand"></aside>
      </div>
      <p class="sh-honest"><b>this is a what-if.</b> with another fee, traders would act differently, and a calm pool would have its own depth, so the same trade there would not get the same amount. nobody paid these fees to calm.</p>
      <details class="sh-more" id="rp-how"><summary>how the replay works</summary><div>
        <p>each trade is a real one, read from its own pumpswap event: what it put in, the reserves it was priced on, and the fee pumpswap charged. calm's rule keeps a memory of recent trading. each trade adds its share of the pool to it, and the memory halves about every half minute. the fee is what that memory gives just before the trade.</p>
        <p>"lower" means the trade would have come out with more on the same reserves. a trade counts only once nothing from before the window can change its fee. it is the same integer maths calm's program uses.</p>
        <p>the memory halves on a clock that started when calm's pool opened. a trade just before a tick and one just after can get different fees, and a pool opened at another moment would tick at other moments. so the replay runs on calm's own clock, then on every other setting of it. when they disagree by much, you see a range.</p>
        <p>pumpswap's fee depends on the coin's size and on the route. some steps inside a longer route are charged 0.05%, and they are drawn at that rate.</p>
      </div></details>
      <details class="sh-more" id="sh-table"><summary>every trade, as a table</summary><div class="sh-tw" tabindex="0" role="region" aria-label="every trade on the tape"></div></details>
      <p class="rp-sr" id="rp-live" role="status"></p>
    </article>

    <div class="rp-end">
      <div><h2>this rule runs one pool today: $calm.</h2><p>an ai keeps testing new ones. the program refuses any rule that could charge more than 10%.</p></div>
      <p class="rp-ways"><a class="btn primary" href="/trade">see it live \u2192</a><a class="btn glass" href="/how">how calm works</a></p>
    </div>
  </section>
</main>
<footer class="foot">
  <div class="wrap foot-in">
    <div class="foot-brand"><svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="48"/><path d="M10 62 L90 62"/></svg><div><b>calm</b><span>calm is cheap. panic is expensive.</span></div></div>
    <!-- foot-nav --><nav class="foot-nav" aria-label="all pages"><span class="fn-row"><a href="/">home</a><a href="/how">how it works</a><a href="/trade">trade</a><a href="/#liquidity">earn</a><a href="/arena">beat the ai</a><a href="/replay" aria-current="page">fee replay</a><a href="/sandwich">sandwich check</a><a href="/bag">bag check</a><a href="/quantum">quantum check</a><a href="/proof">proof</a><a href="/source/lean/">proof files</a></span><span class="fn-row" data-stake-preview><span class="fn-i"><a href="/stake">staking</a><i class="net-tag">devnet</i></span><a href="/holders">holder desk</a><span class="fn-i"><a href="/unlocks">unlocks</a><i class="net-tag">devnet</i></span><a href="/lock-calculator">lock calculator</a></span></nav><!-- /foot-nav -->
    <p class="fine foot-ca"><span class="k">ca</span> <code data-ca-full>5jC1ALpUDKvQpSBUPS273v3YdSsGzduc8Fw3xjYUpump</code> <button type="button" class="chip" data-copy-ca aria-label="copy the contract address">copy</button> <a href="https://pump.fun/coin/5jC1ALpUDKvQpSBUPS273v3YdSsGzduc8Fw3xjYUpump" target="_blank" rel="noopener">view on pump.fun \u2197</a></p>
    <p class="fine foot-x"><a href="https://x.com/CalmPool" target="_blank" rel="noopener"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M17.75 3h3.07l-6.7 7.66L22 21h-6.17l-4.83-6.32L5.47 21H2.4l7.17-8.2L2 3h6.33l4.37 5.78zm-1.08 16.18h1.7L7.4 4.73H5.58z"/></svg>@calmpool on x \u2197</a></p>
    <p class="fine credits-line">built with lean 4, lean-svm, litesvm, agave, sha-256 and wots+. credit is thanks, not endorsement. <a href="/proof#credits">credits \u2192</a></p>
  </div>
</footer>
<div class="grain" aria-hidden="true"></div>
<script type="module" src="/assets/page.js"></script>
</body>
</html>
`),sandwich:p(`<!doctype html>
<html lang="en" data-mood="calm">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>sandwich check \xB7 calm</title>
<meta name="description" content="paste any pump.fun coin and see the most a sandwich bot could take from a buy on pumpswap right now, the slippage limit that leaves it nothing, and the same buy under calm's fee rule. no wallet.">
<meta property="og:title" content="sandwich check \xB7 calm">
<meta property="og:description" content="paste any pump.fun coin and see the most a sandwich bot could take from a buy on pumpswap right now, the slippage limit that leaves it nothing, and the same buy under calm's fee rule. no wallet.">
<meta name="twitter:description" content="paste any pump.fun coin and see the most a sandwich bot could take from a buy on pumpswap right now, the slippage limit that leaves it nothing, and the same buy under calm's fee rule. no wallet.">
<meta property="og:image" content="https://calmpool.fun/assets/sandwich-og.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="675">
<meta property="og:image:alt" content="a buy between a bot's buy and its sale, drawn as a sandwich with a bite taken out">
<meta property="og:url" content="https://calmpool.fun/sandwich">
<meta name="twitter:title" content="sandwich check \xB7 calm">
<meta name="twitter:image" content="https://calmpool.fun/assets/sandwich-og.png">
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#050d14">
<link rel="icon" href="/assets/mark.svg" type="image/svg+xml">
<link rel="preload" href="/assets/fonts/inter-latin-wght-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/assets/calm.css">
<link rel="stylesheet" href="/assets/shadow.css">
<link rel="stylesheet" href="/assets/coin-box.css">
<link rel="stylesheet" href="/assets/replay.css">
<link rel="stylesheet" href="/assets/sandwich.css">
</head>
<body>
<a class="skip" href="#main">skip to content</a>
<div class="launch-bar" id="launch-bar"><div class="lb-in"><span class="lb-live"><i aria-hidden="true"></i>$calm is live</span><span class="lb-ca"><span class="k">ca</span><code class="lb-v" data-ca-full>5jC1ALpUDKvQpSBUPS273v3YdSsGzduc8Fw3xjYUpump</code><button type="button" class="chip lb-copy" data-copy-ca aria-label="copy the contract address">copy</button></span><a class="lb-buy" href="/trade#swap">buy here \u2192</a><a class="lb-view" href="https://pump.fun/coin/5jC1ALpUDKvQpSBUPS273v3YdSsGzduc8Fw3xjYUpump" target="_blank" rel="noopener">view on pump.fun \u2197</a></div><p class="lb-demo" data-demo-label hidden>the market on this site is a replay of real $pnut trades, not calm's. calm's pool opens shortly; the live market replaces this replay.</p></div>
<header class="top">
  <div class="top-in">
    <a class="brand" href="/" aria-label="calm home"><svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="48"/><path d="M10 62 L90 62"/></svg><span>calm</span></a>
    <!-- nav --><nav class="nav-main" id="nav-main" aria-label="pages"><a href="/">home</a><a href="/how">how</a><a href="/trade">trade</a><a href="/#liquidity">earn</a><span class="nav-g" data-nav-group data-stake-preview><a href="/stake">staking</a><i class="net-tag">devnet</i><button type="button" class="nav-more" aria-expanded="false" aria-controls="nav-sub-stake" aria-label="more staking pages"><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5"/></svg></button><span class="nav-sub glass" id="nav-sub-stake" hidden><a href="/holders"><b>holder desk</b><span>check a balance, plan a split</span></a><a href="/unlocks"><b>unlocks<i class="net-tag">devnet</i></b><span>track test locks</span></a><a href="/lock-calculator"><b>lock calculator</b><span>a simulation, no wallet</span></a></span></span><a href="/arena">beat the ai</a><span class="nav-g" data-nav-group><a href="/replay" aria-current="location">tools</a><button type="button" class="nav-more" aria-expanded="false" aria-controls="nav-sub-tools" aria-label="more tools pages"><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5"/></svg></button><span class="nav-sub glass" id="nav-sub-tools" hidden><a href="/replay"><b>fee replay</b><span>any pump.fun coin, on calm\u2019s fee</span></a><a href="/sandwich" aria-current="page"><b>sandwich check</b><span>what a bot could take from a buy</span></a><a href="/bag"><b>bag check</b><span>what the pool would really pay you</span></a><a href="/quantum"><b>quantum check</b><span>any swap, with ml-dsa-44</span></a></span></span><a href="/proof">proof</a></nav><!-- /nav -->
    <div class="top-r">
      <span class="demo-wrap" data-demo-label hidden><button type="button" class="pill demo" id="demo-pill" aria-expanded="false" aria-controls="demo-tip"><i aria-hidden="true"></i>demo data</button><span class="tip glass" id="demo-tip" role="note" hidden></span></span>
      <a class="x-top" href="https://x.com/CalmPool" target="_blank" rel="noopener" aria-label="calm on x, @CalmPool" title="@calmpool on x"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M17.75 3h3.07l-6.7 7.66L22 21h-6.17l-4.83-6.32L5.47 21H2.4l7.17-8.2L2 3h6.33l4.37 5.78zm-1.08 16.18h1.7L7.4 4.73H5.58z"/></svg></a>
      <a class="btn sm primary" href="/trade#swap">buy $calm</a>
      <button type="button" class="menu-b" id="menu-b" aria-expanded="false" aria-controls="menu" aria-haspopup="dialog" aria-label="menu"><i aria-hidden="true"></i>menu</button>
    </div>
  </div>
</header>
<!-- menu --><dialog class="menu" id="menu" aria-labelledby="menu-h"><div class="mn-in">
  <div class="mn-top"><p class="mn-h" id="menu-h">where do you want to go?</p><button type="button" class="x" id="menu-x" aria-label="close the menu">\xD7</button></div>
  <ul class="mn-choices"><li><a class="mn-go" href="/how"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 13c1.5-3.4 3-3.4 4.5 0s3 3.4 4.5 0 3-3.4 4.5 0 3 3.4 4.5 0"/></svg><span class="mn-t">see how it works</span><span class="mn-d">what the fee does, in plain words.</span></a></li><li><a class="mn-go" href="/trade#swap"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 9h14l-3.5-3.5M19 15H5l3.5 3.5"/></svg><span class="mn-t">trade</span><i class="mn-tag" data-net="mainnet" hidden>real sol</i><span class="mn-d">swap sol and $calm in the calm pool.</span></a></li><li><a class="mn-go" href="/#liquidity"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.8c3.7 4.3 5.6 7.2 5.6 9.9a5.6 5.6 0 0 1-11.2 0C6.4 11 8.3 8.1 12 3.8z"/></svg><span class="mn-t">earn fees from the pool</span><i class="mn-tag" data-net="mainnet" hidden>real sol</i><span class="mn-d">add sol and $calm. share the fees, and the price risk.</span></a></li><li><a class="mn-go" href="/arena"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4.5V19.5H20.5M7 15.5c5.5 0 5.5-9 12.5-9.5"/></svg><span class="mn-t">beat the ai</span><i class="mn-tag free">free</i><span class="mn-d">draw a fee curve and get a score. no wallet needed.</span></a></li></ul>
  <nav class="mn-all" aria-label="all pages"><p class="mn-k">all pages</p><ul><li><a href="/">home</a></li><li><a href="/how">how it works</a></li><li><a href="/trade">trade</a></li><li><a href="/#liquidity">earn</a></li><li class="mn-g" data-stake-preview><a href="/stake">staking</a><i class="net-tag">devnet</i><ul><li><a href="/holders">holder desk</a></li><li><a href="/unlocks">unlocks</a><i class="net-tag">devnet</i></li><li><a href="/lock-calculator">lock calculator</a></li></ul></li><li><a href="/arena">beat the ai</a></li><li><a href="/replay">fee replay</a></li><li><a href="/sandwich" aria-current="page">sandwich check</a></li><li><a href="/bag">bag check</a></li><li><a href="/quantum">quantum check</a></li><li><a href="/proof">proof</a></li></ul></nav>
</div></dialog><!-- /menu -->

<main id="main" class="wrap page rp sw">
  <section id="sandwich-check" aria-labelledby="rp-title">
    <p class="eyebrow"><span class="live-dot" aria-hidden="true"></span>sandwich check</p>
    <h1 id="rp-title">how big a <em>bite</em> could a bot take?</h1>
    <p class="lead">a sandwich bot buys just before you and sells just after. see the most it could take.</p>

    <form id="rp-form" class="glass rp-ask" autocomplete="off" novalidate>
      <canvas id="rp-water" class="rp-water" aria-hidden="true"></canvas>
      <label for="rp-input">coin address or pump.fun link</label>
      <div class="rp-field">
        <input id="rp-input" type="text" inputmode="text" placeholder="paste it here" aria-describedby="rp-msg" maxlength="600" spellcheck="false" autocorrect="off" autocapitalize="none" enterkeyhint="go">
        <button class="btn primary" id="rp-go" type="submit">check</button>
      </div>
      <div class="rp-under">
        <p class="rp-msg" id="rp-msg" role="status" data-kind="tip"><span>it starts by itself. no wallet, read only.</span></p>
        <div class="rp-try" id="rp-try" role="group" aria-label="coins to try"><span>or try</span></div>
      </div>
    </form>

    <article class="glass shadow rp-res sw-res wait" id="rp-res" aria-labelledby="sw-coin" aria-busy="true" data-kind="none">
      <header class="sw-top">
        <div class="rp-id"><h2 id="sw-coin" dir="auto">$calm</h2><p><bdi id="sw-name">calm pool</bdi></p></div>
        <button type="button" class="btn glass sm" id="sw-link" disabled>copy link</button>
      </header>

      <div class="sw-main" id="sw-main">
        <div class="sw-head" id="sw-head" tabindex="-1">
          <p class="sw-big" id="sw-big">&nbsp;</p>
          <p class="sw-verdict" id="sw-verdict">reading the pool\u2026</p>
        </div>
        <p class="sw-less" id="sw-less">&nbsp;</p>
        <figure class="sw-fig" id="sw-fig">
          <canvas id="sw-stack" role="img" aria-label="reading the pool"></canvas>
          <ol class="sw-steps" id="sw-steps" aria-hidden="true"><li><i>1</i><b></b><span></span><em></em></li><li><i>2</i><b></b><span></span><em></em></li><li><i>3</i><b></b><span></span><em></em></li></ol>
          <figcaption id="sw-cap">&nbsp;</figcaption>
        </figure>
        <form class="sw-ask" id="sw-form" autocomplete="off" novalidate>
          <div class="sw-f">
            <label for="sw-buy">you buy with</label>
            <div class="sw-in"><input id="sw-buy" type="text" inputmode="decimal" value="1" maxlength="24" aria-describedby="sw-say" enterkeyhint="done"><span aria-hidden="true">sol</span></div>
            <div class="sw-chips" id="sw-sizes" role="group" aria-label="buy sizes, in sol"></div>
          </div>
          <div class="sw-f">
            <label for="sw-limit">slippage limit</label>
            <div class="sw-in"><input id="sw-limit" type="text" inputmode="decimal" value="10" maxlength="12" aria-describedby="sw-say" enterkeyhint="done"><span aria-hidden="true">%</span></div>
            <div class="sw-chips" id="sw-limits" role="group" aria-label="slippage limits"></div>
          </div>
          <div class="sw-slide"><p class="sw-now" aria-hidden="true"><span>slippage limit</span><b id="sw-now">10%</b></p><input type="range" id="sw-range" min="0" max="150" step="1" value="70" aria-label="slippage limit"><div class="sw-ticks" id="sw-ticks" aria-hidden="true"></div></div>
          <p class="sw-say" id="sw-say" role="status">the limit is how far the price may move against you before your buy is called off.</p>
        </form>
        <div class="sw-note"><p class="sw-why" id="sw-why">&nbsp;</p><p class="sw-why" id="sw-other">&nbsp;</p></div>
      </div>

      <ul class="rp-meta" aria-label="what this stands on"><li id="sw-size">reading\u2026</li><li id="sw-fee">pumpswap's fee</li><li id="sw-read">its latest trades</li><li><b>the most a bot could take, not a forecast</b></li><li><a id="sw-ex" href="https://explorer.solana.com/address/5jC1ALpUDKvQpSBUPS273v3YdSsGzduc8Fw3xjYUpump" target="_blank" rel="noopener">5jC1\u2026pump \u2197<span class="rp-sr"> on the solana explorer</span></a></li><li><a id="sw-replay" href="/replay">its fee replay \u2192</a></li><li><a id="sw-bag" href="/bag">its bag check \u2192</a></li><li class="old" id="sw-old" hidden>an older copy: the chain is slow just now</li></ul>

      <div class="sw-two" id="sw-two">
        <section class="sw-card sw-safe" aria-labelledby="sw-safe-h">
          <h3 id="sw-safe-h">a limit that is not worth attacking</h3>
          <p class="sw-num" id="sw-safe-n">\xB7</p>
          <p id="sw-safe-t">&nbsp;</p>
          <button type="button" class="btn primary" id="sw-safe-b" hidden>set it</button>
          <p class="sw-care" id="sw-safe-f"></p>
          <div class="sw-odds" id="sw-odds" aria-hidden="true">
            <p><span>a bot could take</span><b id="sw-odds-t">\xB7</b></p><div class="sw-plot t"><svg id="sw-odds-ts" viewBox="0 0 100 40" preserveAspectRatio="none"></svg></div>
            <div id="sw-odds-r"><p><span>your buy would have failed</span><b id="sw-odds-f">\xB7</b></p><div class="sw-plot"><svg id="sw-odds-fs" viewBox="0 0 100 40" preserveAspectRatio="none"></svg></div></div>
            <div class="sw-ticks" id="sw-odds-k"></div><p class="sw-axis">slippage limit</p>
          </div>
          <div class="sw-free"><p id="sw-free-t">&nbsp;</p><button type="button" class="btn glass sm" id="sw-free-b" hidden>try it</button></div>
        </section>
        <section class="sw-card sw-calm" aria-labelledby="sw-calm-h">
          <h3 id="sw-calm-h">the same buy under calm's live rule</h3>
          <p class="sw-fine">calm only takes buys that spend a set amount of sol, so both sides here are that kind.</p>
          <div class="sw-pair">
            <figure><canvas id="sw-mini-p" aria-hidden="true"></canvas><figcaption><span>pumpswap</span><b id="sw-take-p">\xB7</b></figcaption></figure>
            <figure><canvas id="sw-mini-c" aria-hidden="true"></canvas><figcaption><span>calm's rule</span><b id="sw-take-c">\xB7</b></figcaption></figure>
          </div>
          <p class="sw-says" id="sw-calm-t">&nbsp;</p>
          <p id="sw-calm-w">&nbsp;</p>
          <div class="sw-facts"><div class="sw-tw"><table><caption class="rp-sr">the bot's best attack, trade by trade</caption><thead><tr><td></td><th scope="col">pumpswap</th><th scope="col">calm's rule</th></tr></thead><tbody id="sw-rows"><tr><th scope="row">fee on the bot's buy</th><td>\xB7</td><td>\xB7</td></tr><tr><th scope="row">fee on your buy</th><td>\xB7</td><td>\xB7</td></tr><tr><th scope="row">fee on the bot's sale</th><td>\xB7</td><td>\xB7</td></tr><tr><th scope="row">the bot buys with</th><td>\xB7</td><td>\xB7</td></tr><tr><th scope="row">the bot keeps</th><td>\xB7</td><td>\xB7</td></tr><tr><th scope="row">you get, no bot</th><td>\xB7</td><td>\xB7</td></tr><tr><th scope="row">you get, after that attack</th><td>\xB7</td><td>\xB7</td></tr><tr><th scope="row">not worth attacking up to</th><td>\xB7</td><td>\xB7</td></tr></tbody></table></div>
          <p class="sw-fine">calm's side is a pool of the same depth, quiet until this block. after recent trades its fees start higher. pumpswap's depth can include a virtual reserve, and then the same real sol in calm would make a smaller pool.</p>
          <p class="sw-fine">in a big pool a bot could split its trades into pieces too small for calm's rule to notice, and take more than this.</p></div>
        </section>
      </div>

      <section class="sw-scan" aria-labelledby="sw-scan-h">
        <h3 id="sw-scan-h">reading its latest trades\u2026</h3>
        <p id="sw-scan-t">&nbsp;</p>
        <ul id="sw-scan"></ul>
        <p class="sw-fine">what counts: a buy, another buy after it, then a sale of the same coins (to 0.01%) at a gain, all in one block and in separate transactions. the trades carry no wallet names, so it is only "looks like". a bot that splits its trades or waits a block is not found.</p>
      </section>

      <details class="sh-more" id="sw-how"><summary>how each number is worked out</summary><div>
        <p><b>the pool.</b> the reserves pumpswap sets its price by, as the latest trade left them, read from its own trade events. that is the sol the pool holds plus any virtual reserve pumpswap adds, and the trades give only the two together, so the sol really in there can be lower. calm adds none, so the same real sol there can make a smaller pool, with other numbers than these. the fee is the one its newest trades really paid. steps inside a longer route pay less and are left out. nothing newer is known, and a buy before yours changes the answer.</p>
        <p><b>two kinds of buy.</b> one spends a set amount of sol, and slippage means fewer coins. the other fixes the coins, and slippage means paying more sol, up to the limit. pumpswap takes both, and its real trades show both. the big number is for whichever pays a bot more, and a limit or a size is only called not worth attacking when that is true of both.</p>
        <p><b>the attack.</b> the bot buys, you buy, the bot sells all it bought, with nothing in between. every size the bot could pick is searched for the one that earns it most while your buy still passes its limit. the page uses whole lamports and coin units, by the same steps as the programs. a bot that splits its trades is not tried. on pumpswap splitting gains it next to nothing. under calm's rule it can, because a trade under 1/20,000 of the pool leaves no mark.</p>
        <p><b>pumpswap's fee</b> is charged in sol on both sides, <span id="sw-lp">and only part of it stays in the pool</span>. the fee goes by the coin's size and is held still for the three trades.</p>
        <p><b>calm's fee</b> is charged on what goes in, and all of it stays in the pool. each trade adds its share of the pool to the rule's memory, and trades in one block meet it before any of it fades. so a bot's own buy raises your fee and its own on the way out. that is why bigger is not always better for the bot, and why your own buy pays more when it is attacked.</p>
        <p><b>after the attack</b> means after the one that pays the bot most. under calm's rule a bigger attack can cost you more and still leave the bot something.</p>
        <p><b>the failed tries.</b> after each trade on the tape, a buy of this size is priced again with the trades of the next 5 seconds ahead of it. it fails when it would bring fewer coins than its quote less the limit.</p>
        <p><b>"not worth attacking"</b> means a take of 0.001 sol or less. that is our allowance for the bot's costs: its two transactions pay the network at least 0.00001 sol, plus whatever it takes to land in the right order. a bot with lower costs could still bother.</p>
        <p><b>the bot's take</b> is before those costs. it is not the same as what you lose: part of that goes to fees and part stays in the pool.</p>
      </div></details>
      <p class="rp-sr" id="sw-live" role="status"></p>
    </article>

    <div class="rp-end">
      <div><h2>calm's rule runs one pool today: $calm.</h2><p>trades that pile into one block pay more there. that is the whole idea.</p></div>
      <p class="rp-ways"><a class="btn primary" href="/how">how calm works \u2192</a><a class="btn glass" id="sw-back" href="/replay">fee replay</a></p>
    </div>
  </section>
</main>
<footer class="foot">
  <div class="wrap foot-in">
    <div class="foot-brand"><svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="48"/><path d="M10 62 L90 62"/></svg><div><b>calm</b><span>calm is cheap. panic is expensive.</span></div></div>
    <!-- foot-nav --><nav class="foot-nav" aria-label="all pages"><span class="fn-row"><a href="/">home</a><a href="/how">how it works</a><a href="/trade">trade</a><a href="/#liquidity">earn</a><a href="/arena">beat the ai</a><a href="/replay">fee replay</a><a href="/sandwich" aria-current="page">sandwich check</a><a href="/bag">bag check</a><a href="/quantum">quantum check</a><a href="/proof">proof</a><a href="/source/lean/">proof files</a></span><span class="fn-row" data-stake-preview><span class="fn-i"><a href="/stake">staking</a><i class="net-tag">devnet</i></span><a href="/holders">holder desk</a><span class="fn-i"><a href="/unlocks">unlocks</a><i class="net-tag">devnet</i></span><a href="/lock-calculator">lock calculator</a></span></nav><!-- /foot-nav -->
    <p class="fine foot-ca"><span class="k">ca</span> <code data-ca-full>5jC1ALpUDKvQpSBUPS273v3YdSsGzduc8Fw3xjYUpump</code> <button type="button" class="chip" data-copy-ca aria-label="copy the contract address">copy</button> <a href="https://pump.fun/coin/5jC1ALpUDKvQpSBUPS273v3YdSsGzduc8Fw3xjYUpump" target="_blank" rel="noopener">view on pump.fun \u2197</a></p>
    <p class="fine foot-x"><a href="https://x.com/CalmPool" target="_blank" rel="noopener"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M17.75 3h3.07l-6.7 7.66L22 21h-6.17l-4.83-6.32L5.47 21H2.4l7.17-8.2L2 3h6.33l4.37 5.78zm-1.08 16.18h1.7L7.4 4.73H5.58z"/></svg>@calmpool on x \u2197</a></p>
    <p class="fine credits-line">built with lean 4, lean-svm, litesvm, agave, sha-256 and wots+. credit is thanks, not endorsement. <a href="/proof#credits">credits \u2192</a></p>
  </div>
</footer>
<div class="grain" aria-hidden="true"></div>
<script type="module" src="/assets/page.js"></script>
</body>
</html>
`,"sandwich"),bag:p(`<!doctype html>
<html lang="en" data-mood="calm">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>bag check \xB7 calm</title>
<meta name="description" content="paste any pump.fun coin that trades on pumpswap and see what the pool would really pay for a whole bag of it: how much the falling price takes, how much the fee takes, and the same bag under calm's fee rule. no wallet.">
<meta property="og:title" content="bag check \xB7 calm">
<meta property="og:description" content="paste any pump.fun coin that trades on pumpswap and see what the pool would really pay for a whole bag of it: how much the falling price takes, how much the fee takes, and the same bag under calm's fee rule. no wallet.">
<meta name="twitter:description" content="paste any pump.fun coin that trades on pumpswap and see what the pool would really pay for a whole bag of it: how much the falling price takes, how much the fee takes, and the same bag under calm's fee rule. no wallet.">
<meta property="og:image" content="https://calmpool.fun/assets/bag-og.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="a sack drawn to scale: what the pool pays at the bottom, the fee on it, and above them what the falling price takes">
<meta property="og:url" content="https://calmpool.fun/bag">
<meta name="twitter:title" content="bag check \xB7 calm">
<meta name="twitter:image" content="https://calmpool.fun/assets/bag-og.png">
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#050d14">
<link rel="icon" href="/assets/mark.svg" type="image/svg+xml">
<link rel="preload" href="/assets/fonts/inter-latin-wght-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/assets/calm.css">
<link rel="stylesheet" href="/assets/shadow.css">
<link rel="stylesheet" href="/assets/coin-box.css">
<link rel="stylesheet" href="/assets/replay.css">
<link rel="stylesheet" href="/assets/sandwich.css">
<link rel="stylesheet" href="/assets/bag.css">
</head>
<body>
<a class="skip" href="#main">skip to content</a>
<div class="launch-bar" id="launch-bar"><div class="lb-in"><span class="lb-live"><i aria-hidden="true"></i>$calm is live</span><span class="lb-ca"><span class="k">ca</span><code class="lb-v" data-ca-full>5jC1ALpUDKvQpSBUPS273v3YdSsGzduc8Fw3xjYUpump</code><button type="button" class="chip lb-copy" data-copy-ca aria-label="copy the contract address">copy</button></span><a class="lb-buy" href="/trade#swap">buy here \u2192</a><a class="lb-view" href="https://pump.fun/coin/5jC1ALpUDKvQpSBUPS273v3YdSsGzduc8Fw3xjYUpump" target="_blank" rel="noopener">view on pump.fun \u2197</a></div><p class="lb-demo" data-demo-label hidden>the market on this site is a replay of real $pnut trades, not calm's. calm's pool opens shortly; the live market replaces this replay.</p></div>
<header class="top">
  <div class="top-in">
    <a class="brand" href="/" aria-label="calm home"><svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="48"/><path d="M10 62 L90 62"/></svg><span>calm</span></a>
    <!-- nav --><nav class="nav-main" id="nav-main" aria-label="pages"><a href="/">home</a><a href="/how">how</a><a href="/trade">trade</a><a href="/#liquidity">earn</a><span class="nav-g" data-nav-group data-stake-preview><a href="/stake">staking</a><i class="net-tag">devnet</i><button type="button" class="nav-more" aria-expanded="false" aria-controls="nav-sub-stake" aria-label="more staking pages"><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5"/></svg></button><span class="nav-sub glass" id="nav-sub-stake" hidden><a href="/holders"><b>holder desk</b><span>check a balance, plan a split</span></a><a href="/unlocks"><b>unlocks<i class="net-tag">devnet</i></b><span>track test locks</span></a><a href="/lock-calculator"><b>lock calculator</b><span>a simulation, no wallet</span></a></span></span><a href="/arena">beat the ai</a><span class="nav-g" data-nav-group><a href="/replay" aria-current="location">tools</a><button type="button" class="nav-more" aria-expanded="false" aria-controls="nav-sub-tools" aria-label="more tools pages"><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5"/></svg></button><span class="nav-sub glass" id="nav-sub-tools" hidden><a href="/replay"><b>fee replay</b><span>any pump.fun coin, on calm\u2019s fee</span></a><a href="/sandwich"><b>sandwich check</b><span>what a bot could take from a buy</span></a><a href="/bag" aria-current="page"><b>bag check</b><span>what the pool would really pay you</span></a><a href="/quantum"><b>quantum check</b><span>any swap, with ml-dsa-44</span></a></span></span><a href="/proof">proof</a></nav><!-- /nav -->
    <div class="top-r">
      <span class="demo-wrap" data-demo-label hidden><button type="button" class="pill demo" id="demo-pill" aria-expanded="false" aria-controls="demo-tip"><i aria-hidden="true"></i>demo data</button><span class="tip glass" id="demo-tip" role="note" hidden></span></span>
      <a class="x-top" href="https://x.com/CalmPool" target="_blank" rel="noopener" aria-label="calm on x, @CalmPool" title="@calmpool on x"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M17.75 3h3.07l-6.7 7.66L22 21h-6.17l-4.83-6.32L5.47 21H2.4l7.17-8.2L2 3h6.33l4.37 5.78zm-1.08 16.18h1.7L7.4 4.73H5.58z"/></svg></a>
      <a class="btn sm primary" href="/trade#swap">buy $calm</a>
      <button type="button" class="menu-b" id="menu-b" aria-expanded="false" aria-controls="menu" aria-haspopup="dialog" aria-label="menu"><i aria-hidden="true"></i>menu</button>
    </div>
  </div>
</header>
<!-- menu --><dialog class="menu" id="menu" aria-labelledby="menu-h"><div class="mn-in">
  <div class="mn-top"><p class="mn-h" id="menu-h">where do you want to go?</p><button type="button" class="x" id="menu-x" aria-label="close the menu">\xD7</button></div>
  <ul class="mn-choices"><li><a class="mn-go" href="/how"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 13c1.5-3.4 3-3.4 4.5 0s3 3.4 4.5 0 3-3.4 4.5 0 3 3.4 4.5 0"/></svg><span class="mn-t">see how it works</span><span class="mn-d">what the fee does, in plain words.</span></a></li><li><a class="mn-go" href="/trade#swap"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 9h14l-3.5-3.5M19 15H5l3.5 3.5"/></svg><span class="mn-t">trade</span><i class="mn-tag" data-net="mainnet" hidden>real sol</i><span class="mn-d">swap sol and $calm in the calm pool.</span></a></li><li><a class="mn-go" href="/#liquidity"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.8c3.7 4.3 5.6 7.2 5.6 9.9a5.6 5.6 0 0 1-11.2 0C6.4 11 8.3 8.1 12 3.8z"/></svg><span class="mn-t">earn fees from the pool</span><i class="mn-tag" data-net="mainnet" hidden>real sol</i><span class="mn-d">add sol and $calm. share the fees, and the price risk.</span></a></li><li><a class="mn-go" href="/arena"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4.5V19.5H20.5M7 15.5c5.5 0 5.5-9 12.5-9.5"/></svg><span class="mn-t">beat the ai</span><i class="mn-tag free">free</i><span class="mn-d">draw a fee curve and get a score. no wallet needed.</span></a></li></ul>
  <nav class="mn-all" aria-label="all pages"><p class="mn-k">all pages</p><ul><li><a href="/">home</a></li><li><a href="/how">how it works</a></li><li><a href="/trade">trade</a></li><li><a href="/#liquidity">earn</a></li><li class="mn-g" data-stake-preview><a href="/stake">staking</a><i class="net-tag">devnet</i><ul><li><a href="/holders">holder desk</a></li><li><a href="/unlocks">unlocks</a><i class="net-tag">devnet</i></li><li><a href="/lock-calculator">lock calculator</a></li></ul></li><li><a href="/arena">beat the ai</a></li><li><a href="/replay">fee replay</a></li><li><a href="/sandwich">sandwich check</a></li><li><a href="/bag" aria-current="page">bag check</a></li><li><a href="/quantum">quantum check</a></li><li><a href="/proof">proof</a></li></ul></nav>
</div></dialog><!-- /menu -->

<main id="main" class="wrap page rp sw bg">
  <section id="bag-check" aria-labelledby="rp-title">
    <p class="eyebrow"><span class="live-dot" aria-hidden="true"></span>bag check</p>
    <h1 id="rp-title">what is your bag <em>really</em> worth?</h1>
    <p class="lead">your screen says one number. the pool would pay another.</p>

    <form id="rp-form" class="glass rp-ask" autocomplete="off" novalidate>
      <canvas id="rp-water" class="rp-water" aria-hidden="true"></canvas>
      <label for="rp-input">coin address or pump.fun link</label>
      <div class="rp-field">
        <input id="rp-input" type="text" inputmode="text" placeholder="paste it here" aria-describedby="rp-msg" maxlength="600" spellcheck="false" autocorrect="off" autocapitalize="none" enterkeyhint="go">
        <button class="btn primary" id="rp-go" type="submit">weigh it</button>
      </div>
      <div class="rp-under">
        <p class="rp-msg" id="rp-msg" role="status" data-kind="tip"><span>any pump.fun coin that trades on pumpswap. no wallet, read only.</span></p>
        <div class="rp-try" id="rp-try" role="group" aria-label="coins to try"><span>or try</span></div>
      </div>
    </form>

    <article class="glass shadow rp-res sw-res bg-res wait" id="rp-res" aria-labelledby="bg-coin" aria-busy="false">
      <header class="sw-top">
        <div class="rp-id"><h2 id="bg-coin" dir="auto">example pool</h2><p><bdi id="bg-name">100 sol deep, with a 1% fee</bdi></p></div>
        <button type="button" class="btn glass sm" id="bg-link" disabled>copy link</button>
      </header>

      <div class="bg-main" id="bg-main">
        <div class="bg-head" id="bg-head" tabindex="-1">
          <p class="bg-screen" id="bg-screen">&nbsp;</p>
          <p class="sw-big" id="bg-big">&nbsp;</p>
          <p class="sw-verdict" id="bg-verdict">&nbsp;</p>
        </div>
        <figure class="bg-fig" id="bg-fig">
          <canvas id="bg-sack" role="img" aria-label="a sack, waiting for its coins"></canvas>
          <p class="bg-full" id="bg-full" aria-hidden="true"><span>you get</span><b></b></p>
          <ol class="bg-rows" id="bg-rows" aria-label="where the screen's number goes"><li><b></b><span></span></li><li><b></b><span></span></li><li><b></b><span></span></li></ol>
          <figcaption>drag the bag to make it bigger. a full one is what the screen says.</figcaption>
        </figure>
        <form class="bg-ask" id="bg-form" autocomplete="off" novalidate>
          <div class="bg-slide">
            <p class="bg-now"><label for="bg-range">bag size</label><b id="bg-now"></b></p>
            <input type="range" id="bg-range" min="0" max="1000" step="1" value="435">
            <div class="sw-ticks" id="bg-ticks" aria-hidden="true"></div>
            <p class="bg-axis" id="bg-axis" aria-hidden="true">compared with the coins in the pool</p>
          </div>
          <div class="sw-f">
            <label for="bg-coins">coins in your bag</label>
            <div class="sw-in"><input id="bg-coins" type="text" inputmode="text" maxlength="32" spellcheck="false" autocapitalize="none" aria-describedby="bg-say" enterkeyhint="done"><span id="bg-unit" aria-hidden="true">coins</span></div>
          </div>
          <div class="sw-f">
            <p class="bg-l" id="bg-sizes-l">or what the screen shows, in sol</p>
            <div class="sw-chips" id="bg-sizes" role="group" aria-labelledby="bg-sizes-l"></div>
          </div>
          <p class="sw-say" id="bg-say" role="status">&nbsp;</p>
        </form>
      </div>

      <ul class="rp-meta" aria-label="what this stands on"><li id="bg-size">&nbsp;</li><li id="bg-fee"></li><li id="bg-read"></li><li class="r" id="bg-proof"></li><li class="r"><a id="bg-ex" href="https://explorer.solana.com" target="_blank" rel="noopener">&nbsp;</a></li><li class="r"><a id="bg-replay" href="/replay">its fee replay \u2192</a></li><li class="r"><a id="bg-sand" href="/sandwich">its sandwich check \u2192</a></li><li class="old" id="bg-old" hidden>an older copy: the chain is slow just now</li></ul>

      <div class="bg-two">
        <section class="sw-card bg-push" aria-labelledby="bg-push-h">
          <h3 id="bg-push-h">this sale would push the price down</h3>
          <p class="sw-num" id="bg-push">\xB7</p>
          <div class="bg-plot" aria-hidden="true"><svg id="bg-curve" viewBox="0 0 100 100" preserveAspectRatio="none"><path class="p"/><path class="f"/><path class="q"/><path class="l"/></svg><i class="bg-y">price</i><i class="bg-x">your coins, sold one after another \u2192</i></div>
          <p id="bg-fall">&nbsp;</p>
          <p class="sw-fine">the first coin gets the price on the screen, and each one after it a little less. the colors are the bag's, and so are the areas. the fee is the gold line under the white one, and a small fee is a very thin one.</p>
        </section>
        <section class="sw-card bg-kept" aria-labelledby="bg-kept-h">
          <h3 id="bg-kept-h">about the biggest bag that still brings 95%</h3>
          <p class="sw-num" id="bg-kept">\xB7</p>
          <p id="bg-kept-t">&nbsp;</p>
          <div class="bg-try"><button type="button" class="btn primary" id="bg-kept-b" hidden>try that bag</button><canvas id="bg-kept-s" aria-hidden="true"></canvas></div>
          <p class="bg-pieces" id="bg-pieces">&nbsp;</p>
        </section>
      </div>
      <section class="sw-card bg-calm" aria-labelledby="bg-calm-h">
        <h3 id="bg-calm-h">the same bag under calm's live rule</h3>
        <p class="sw-says" id="bg-calm-t">&nbsp;</p>
        <div class="bg-fees"><table><caption class="rp-sr">what each pool would take as its fee, and pay</caption><thead><tr><th scope="col">pool</th><th scope="col">its fee</th><th scope="col">on this bag, to one scale</th><th scope="col">you get</th></tr></thead><tbody id="bg-fees"><tr><th scope="row">pumpswap</th><td>\xB7</td><td></td><td>\xB7</td></tr><tr><th scope="row">calm, when quiet</th><td>\xB7</td><td></td><td>\xB7</td></tr><tr><th scope="row">calm, at its highest</th><td>\xB7</td><td></td><td>\xB7</td></tr></tbody></table></div>
        <p id="bg-calm-w">&nbsp;</p>
        <p class="sw-fine" id="bg-depth">calm's side is a pool of the same depth. pumpswap's depth can include a virtual reserve, and then the same real sol in calm would make a smaller pool.</p>
      </section>

      <details class="sh-more" id="bg-how"><summary>how each number is worked out</summary><div>
        <p><b>what the screen says.</b> your coins, times the price that the pool's reserves give after its latest trade. wallets and charts show about that. it is the price of the next single coin, not of a whole bag.</p>
        <p><b>what the pool would pay.</b> pumpswap's own sum for a sale of all of it at once, in whole lamports and coin units: the sol reserve times your coins, over the coin reserve plus your coins. then its three fees come off, each rounded up. <span id="bg-tested">on a coin's page it is tried on that coin's own latest sells.</span></p>
        <p><b>the falling price</b> is what the screen says less that sum before its fees. <b>the fee</b> is the rest. so the three amounts always add up to the screen's number, also as they are written here: what rounding leaves over goes to the amount it fits best.</p>
        <p><b>how far the price falls</b> compares the reserves before and after the sale. a bag that is small next to the pool pushes it down by about twice its share of the pool.</p>
        <p><b>the fee</b> is the one the newest trades really paid, <span id="bg-stays">and only part of it stays in the pool</span>. pumpswap sets it by the coin's size. steps inside a longer route pay less and are left out.</p>
        <p><b>the reserves</b> are the ones pumpswap sets its price by, read from its own trade events. that is the sol the pool holds plus any virtual reserve pumpswap adds. a sale is paid from the real sol alone, and one that needs more is refused whole. the newest trade says how much is virtual, so the page stops at the most the pool can pay, and says so. when a trade leaves that out, a bag that needs over a quarter of the reserve is only said to bring "at most" that.</p>
        <p><b>how many coins exist</b> is in the newest trade too, and the page says when a bag is bigger than that. when a trade leaves it out, the page says when a bag is bigger than the pool's own coins, and that it does not know if so many exist.</p>
        <p><b>calm's side</b> is one sale by calm's own program's sum, on the same reserves. its fee is taken from the coins that go in, before they reach the price, and shown here as the sol it costs you. it is set before your sale, by the trades of the moments before. "quiet" is a pool with none of those. "right after the trades just read" starts from what this coin's own latest trades would have left behind. calm forgets by halves, at fixed steps counted from the moment its pool opened. no calm pool of this coin ever opened, so every setting of that clock is tried, and the range is the lowest and the highest fee they give. "at its highest" is the 10% cap in the rule, for a rush.</p>
        <p><b>in pieces.</b> on pumpswap many small sales with no buyer in between bring about the same as one big one, or a little less: its fee goes up as the coin gets smaller. under calm's rule they can bring less, because each one can raise the fee of the next. buyers coming back in between lift the price again, and nobody knows if they will.</p>
        <p><b>your number</b> stays in this page. it is not sent with the lookup. a link you copy carries it after the #, a part that browsers do not send to any site.</p>
      </div></details>
      <p class="rp-sr" id="bg-live" role="status"></p>
    </article>

    <div class="rp-end">
      <div><h2>calm's rule runs one pool today: $calm.</h2><p>its fee rises in a rush and falls when it is quiet. no fee rule stops a big sale from pushing the price down.</p></div>
      <p class="rp-ways"><a class="btn primary" href="/how">how calm works \u2192</a><a class="btn glass" id="bg-back" href="/sandwich">sandwich check</a></p>
    </div>
  </section>
</main>
<footer class="foot">
  <div class="wrap foot-in">
    <div class="foot-brand"><svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="48"/><path d="M10 62 L90 62"/></svg><div><b>calm</b><span>calm is cheap. panic is expensive.</span></div></div>
    <!-- foot-nav --><nav class="foot-nav" aria-label="all pages"><span class="fn-row"><a href="/">home</a><a href="/how">how it works</a><a href="/trade">trade</a><a href="/#liquidity">earn</a><a href="/arena">beat the ai</a><a href="/replay">fee replay</a><a href="/sandwich">sandwich check</a><a href="/bag" aria-current="page">bag check</a><a href="/quantum">quantum check</a><a href="/proof">proof</a><a href="/source/lean/">proof files</a></span><span class="fn-row" data-stake-preview><span class="fn-i"><a href="/stake">staking</a><i class="net-tag">devnet</i></span><a href="/holders">holder desk</a><span class="fn-i"><a href="/unlocks">unlocks</a><i class="net-tag">devnet</i></span><a href="/lock-calculator">lock calculator</a></span></nav><!-- /foot-nav -->
    <p class="fine foot-ca"><span class="k">ca</span> <code data-ca-full>5jC1ALpUDKvQpSBUPS273v3YdSsGzduc8Fw3xjYUpump</code> <button type="button" class="chip" data-copy-ca aria-label="copy the contract address">copy</button> <a href="https://pump.fun/coin/5jC1ALpUDKvQpSBUPS273v3YdSsGzduc8Fw3xjYUpump" target="_blank" rel="noopener">view on pump.fun \u2197</a></p>
    <p class="fine foot-x"><a href="https://x.com/CalmPool" target="_blank" rel="noopener"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M17.75 3h3.07l-6.7 7.66L22 21h-6.17l-4.83-6.32L5.47 21H2.4l7.17-8.2L2 3h6.33l4.37 5.78zm-1.08 16.18h1.7L7.4 4.73H5.58z"/></svg>@calmpool on x \u2197</a></p>
    <p class="fine credits-line">built with lean 4, lean-svm, litesvm, agave, sha-256 and wots+. credit is thanks, not endorsement. <a href="/proof#credits">credits \u2192</a></p>
  </div>
</footer>
<div class="grain" aria-hidden="true"></div>
<script type="module" src="/assets/page.js"></script>
</body>
</html>
`,"bag")};function y(n){let e;try{e=new URL(n,"http://x")}catch{return{of:"replay",all:[],q:new URLSearchParams}}let r=e.searchParams,t=/^\/(replay|sandwich|bag)\/([^/]+)\/?$/.exec(e.pathname);return t?{of:t[1],all:[t[2]],q:r}:{of:["sandwich","bag"].find(o=>r.get("of")===o||e.pathname.startsWith(`/${o}/`))||"replay",all:r.getAll("mint"),q:r}}var _=(n,e)=>{let r=n==="sandwich"?["buy","limit"].filter(t=>/^\d{1,9}(\.\d{1,9})?$/.test(e.get(t)||"")).map(t=>`${t}=${e.get(t)}`).join("&"):"";return r&&`?${r}`},m=n=>{try{return decodeURIComponent(n)}catch{return n}};function d(n){let e=new Set(n.flatMap(r=>m(m(r.slice(0,2e3))).match(/[1-9A-HJ-NP-Za-km-z]+/g)||[]).filter(u));return e.size===1?[...e][0]:null}function A(n,e){let r=(s,l,h="")=>{e.statusCode=s;for(let[f,c]of Object.entries(l))e.setHeader(f,c);return e.end(n.method==="HEAD"?void 0:h)};if(n.method!=="GET"&&n.method!=="HEAD")return r(405,{allow:"GET, HEAD","cache-control":"no-store"});let{of:t,all:o,q:i}=y(n.url),a=o.length&&o.every(s=>s===o[0])&&u(o[0])?o[0]:null;return a?r(200,{"content-type":"text/html; charset=utf-8","cache-control":"public, max-age=0, s-maxage=86400, stale-while-revalidate=604800"},v[t](a)):r(307,{location:d(o)?`/${t}/${d(o)}${_(t,i)}`:`/${t}?coin=`,"cache-control":"public, max-age=0, s-maxage=3600"})}export{A as default,p as preparePage};
