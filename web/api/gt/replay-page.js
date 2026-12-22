import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);
var y=1n<<64n;var O=Object.freeze({1:"4547013b4c040000a0860100bc00000011000000bc01000023010000501a0000f1010000621b000054030000a08601000c00000063000000ae02000095000000e704000013010000db140000b3000000",2:"4547010d880300000d7f01007500000008000000dd010000970000003d1d0000f60100003d1d000054030000097f01001300000044000000b1020000ab000000d5060000bb000000931a000068010000",3:"45470101ac040000ce8201008d0000000f000000e3010000b900000025160000980200002516000059050000bd5f01000b00000055000000c30200001f010000ff0e0000d50000000c15000060000000",4:"4547010838020000a08601007f000000060000008d0200007b00000029260000460200002926000039060000a08601000900000071000000990200007f000000400d0000c0000000321e00008f020000"});var M="123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";function f(t){if(typeof t!="string"||!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(t))return!1;let e=[];for(let r of t){let n=M.indexOf(r);for(let s=0;s<e.length;s++)n+=e[s]*58,e[s]=n&255,n>>=8;for(;n;)e.push(n&255),n>>=8}return e.length+t.match(/^1*/)[0].length===32}function g(t){let e=/<meta property="og:image" content="(https:\/\/[a-z0-9.-]+)\//.exec(t)?.[1];if(!e)throw new Error("replay.html has no og:image");let r=`${e}/api/gt/replay-card?mint=\0`,n="fee replay:  on calm's fee rule";for(let[o,a]of[["og:image",r],["twitter:image",r],["og:url",`${e}/replay/\0`],["og:title",n],["twitter:title",n],["og:image:alt","calm's fee replay: a coin's pumpswap trades put through calm's fee rule, drawn as a river"]]){let l=new RegExp(`(<meta (?:property|name)="${o}" content=")[^"]*(">)`,"g");if(t.match(l)?.length!==1)throw new Error(`replay.html should have one ${o}`);t=t.replace(l,(c,i,h)=>i+a+h)}let s=t.split(/([\0\x01])/);return o=>s.map(a=>a==="\0"?o:a===""?`${o.slice(0,4)}\u2026${o.slice(-4)}`:a).join("")}var x=g(`<!doctype html>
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
<link rel="stylesheet" href="/assets/replay.css">
</head>
<body>
<a class="skip" href="#main">skip to content</a>
<div class="launch-bar" id="launch-bar"><div class="lb-in"><span class="lb-live"><i aria-hidden="true"></i>$calm is live</span><span class="lb-ca"><span class="k">ca</span><code class="lb-v" data-ca-full>5jC1ALpUDKvQpSBUPS273v3YdSsGzduc8Fw3xjYUpump</code><button type="button" class="chip lb-copy" data-copy-ca aria-label="copy the contract address">copy</button></span><a class="lb-buy" href="/trade#swap">buy here \u2192</a><a class="lb-view" href="https://pump.fun/coin/5jC1ALpUDKvQpSBUPS273v3YdSsGzduc8Fw3xjYUpump" target="_blank" rel="noopener">view on pump.fun \u2197</a></div><p class="lb-demo" data-demo-label hidden>the market on this site is a replay of real $pnut trades, not calm's. calm's pool opens shortly; the live market replaces this replay.</p></div>
<header class="top">
  <div class="top-in">
    <a class="brand" href="/" aria-label="calm home"><svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="48"/><path d="M10 62 L90 62"/></svg><span>calm</span></a>
    <!-- nav --><nav class="nav-main" id="nav-main" aria-label="pages"><a href="/">home</a><a href="/how">how</a><a href="/trade">trade</a><a href="/#liquidity">earn</a><span class="nav-g" data-nav-group data-stake-preview><a href="/stake">staking</a><i class="net-tag">devnet</i><button type="button" class="nav-more" aria-expanded="false" aria-controls="nav-sub-stake" aria-label="more staking pages"><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5"/></svg></button><span class="nav-sub glass" id="nav-sub-stake" hidden><a href="/holders"><b>holder desk</b><span>check a balance, plan a split</span></a><a href="/unlocks"><b>unlocks<i class="net-tag">devnet</i></b><span>track test locks</span></a><a href="/lock-calculator"><b>lock calculator</b><span>a simulation, no wallet</span></a></span></span><a href="/arena">beat the ai</a><span class="nav-g" data-nav-group><a href="/replay" aria-current="location">tools</a><button type="button" class="nav-more" aria-expanded="false" aria-controls="nav-sub-tools" aria-label="more tools pages"><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5"/></svg></button><span class="nav-sub glass" id="nav-sub-tools" hidden><a href="/replay" aria-current="page"><b>fee replay</b><span>any pump.fun coin, on calm\u2019s fee</span></a><a href="/sandwich"><b>sandwich check</b><span>what a bot could take from a buy</span></a><a href="/quantum"><b>quantum check</b><span>any swap, with ml-dsa-44</span></a></span></span><a href="/proof">proof</a></nav><!-- /nav -->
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
  <nav class="mn-all" aria-label="all pages"><p class="mn-k">all pages</p><ul><li><a href="/">home</a></li><li><a href="/how">how it works</a></li><li><a href="/trade">trade</a></li><li><a href="/#liquidity">earn</a></li><li class="mn-g" data-stake-preview><a href="/stake">staking</a><i class="net-tag">devnet</i><ul><li><a href="/holders">holder desk</a></li><li><a href="/unlocks">unlocks</a><i class="net-tag">devnet</i></li><li><a href="/lock-calculator">lock calculator</a></li></ul></li><li><a href="/arena">beat the ai</a></li><li><a href="/replay" aria-current="page">fee replay</a></li><li><a href="/sandwich">sandwich check</a></li><li><a href="/quantum">quantum check</a></li><li><a href="/proof">proof</a></li></ul></nav>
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
      <ul class="rp-meta" aria-label="what this covers"><li id="rp-window">reading\u2026</li><li id="rp-rule">calm's live rule</li><li><b>a what-if, not income</b></li><li><a id="rp-sand" href="/sandwich">check a buy on this coin for sandwich bots \u2192</a></li><li class="old" id="rp-old" hidden>an older copy: the chain is slow just now</li></ul>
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
    <!-- foot-nav --><nav class="foot-nav" aria-label="all pages"><span class="fn-row"><a href="/">home</a><a href="/how">how it works</a><a href="/trade">trade</a><a href="/#liquidity">earn</a><a href="/arena">beat the ai</a><a href="/replay" aria-current="page">fee replay</a><a href="/sandwich">sandwich check</a><a href="/quantum">quantum check</a><a href="/proof">proof</a><a href="/source/lean/">proof files</a></span><span class="fn-row" data-stake-preview><span class="fn-i"><a href="/stake">staking</a><i class="net-tag">devnet</i></span><a href="/holders">holder desk</a><span class="fn-i"><a href="/unlocks">unlocks</a><i class="net-tag">devnet</i></span><a href="/lock-calculator">lock calculator</a></span></nav><!-- /foot-nav -->
    <p class="fine foot-ca"><span class="k">ca</span> <code data-ca-full>5jC1ALpUDKvQpSBUPS273v3YdSsGzduc8Fw3xjYUpump</code> <button type="button" class="chip" data-copy-ca aria-label="copy the contract address">copy</button> <a href="https://pump.fun/coin/5jC1ALpUDKvQpSBUPS273v3YdSsGzduc8Fw3xjYUpump" target="_blank" rel="noopener">view on pump.fun \u2197</a></p>
    <p class="fine foot-x"><a href="https://x.com/CalmPool" target="_blank" rel="noopener"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M17.75 3h3.07l-6.7 7.66L22 21h-6.17l-4.83-6.32L5.47 21H2.4l7.17-8.2L2 3h6.33l4.37 5.78zm-1.08 16.18h1.7L7.4 4.73H5.58z"/></svg>@calmpool on x \u2197</a></p>
    <p class="fine credits-line">built with lean 4, lean-svm, litesvm, agave, sha-256 and wots+. credit is thanks, not endorsement. <a href="/proof#credits">credits \u2192</a></p>
  </div>
</footer>
<div class="grain" aria-hidden="true"></div>
<script type="module" src="/assets/page.js"></script>
</body>
</html>
`);function w(t){let e;try{e=new URL(t,"http://x")}catch{return[]}let r=/^\/replay\/([^/]+)\/?$/.exec(e.pathname);return r?[r[1]]:e.searchParams.getAll("mint")}var u=t=>{try{return decodeURIComponent(t)}catch{return t}};function p(t){let e=new Set(t.flatMap(r=>u(u(r.slice(0,2e3))).match(/[1-9A-HJ-NP-Za-km-z]+/g)||[]).filter(f));return e.size===1?[...e][0]:null}function v(t,e){let r=(o,a,l="")=>{e.statusCode=o;for(let[c,i]of Object.entries(a))e.setHeader(c,i);return e.end(t.method==="HEAD"?void 0:l)};if(t.method!=="GET"&&t.method!=="HEAD")return r(405,{allow:"GET, HEAD","cache-control":"no-store"});let n=w(t.url),s=n.length&&n.every(o=>o===n[0])&&f(n[0])?n[0]:null;return s?r(200,{"content-type":"text/html; charset=utf-8","cache-control":"public, max-age=0, s-maxage=86400, stale-while-revalidate=604800"},x(s)):r(307,{location:p(n)?`/replay/${p(n)}`:"/replay?coin=","cache-control":"public, max-age=0, s-maxage=3600"})}export{v as default,g as preparePage};
