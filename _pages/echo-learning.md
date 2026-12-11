---
layout: wide
title: echo learning
permalink: /echo-learning/
description: A Hamiltonian network that learns by running backward, live in your browser.
nav: true
---

<p class="echo-lede">Inference from 0 to <i>T</i>, a momentum flip <i>v</i> → −<i>v</i>, then the echo from <i>T</i> to 2<i>T</i> with the inputs replayed backward and a small nudge on the output toward its target. Each synapse reads its gradient from its own trace. Below, the network, with the output's error fed back to it through a weak gain <i>ε</i>, and one synapse up close: its trace, and the contrastive trace (nudged minus free echo), which ends on −<i>ε</i> times the exact BPTT gradient. From <a href="https://openreview.net/forum?id=3ew4yPTGyN"><i>Echo learning enables biologically plausible temporal credit assignment</i></a> (Dauphin &amp; Pourcel, NeurIPS 2026).</p>

<div class="echo-frame">
  <iframe id="echo-live" src="{{ '/echo/live/index.html' | relative_url }}" title="Hamiltonian echo learning, live: the network with its nudge, and one synapse's trace against the BPTT gradient"></iframe>
</div>
<p class="echo-links"><a href="{{ '/echo/live/index.html' | relative_url }}" target="_blank" rel="noopener">Open full screen</a> · Space plays and pauses, the arrow keys step.</p>

<style>
.echo-lede { max-width: 80ch; }
.echo-frame { border-radius: 16px; overflow: hidden; background: #EAE6F3; margin: 12px 0 8px; }
/* wide screens: the frame is as tall as the animation, up to the window's height between the fixed navbar and footer (the script below sets it) */
#echo-live { display: block; width: 100%; height: clamp(600px, calc(100vh - 100px), 1070px); border: 0; }
.echo-links { font-size: 0.95em; }
</style>

<script>
/* The frame takes the animation's height. Wide screens (over 1000 px): at most the window's height, so the play
   controls, pinned to the bottom of the animation, stay in view between the site's fixed navbar and footer; the frame
   scrolls inside if the window is shorter.
   Narrow screens: the animation stacks its panels, and the frame takes their full height. */
(function () {
  var f = document.getElementById('echo-live');
  function bar(sel) { var e = document.querySelector(sel); return e ? e.offsetHeight : 0; }
  function fit() {
    try {
      var d = f.contentDocument;
      if (!d || !d.documentElement) return;
      var h = d.documentElement.scrollHeight;
      if (f.clientWidth > 1000) h = Math.min(h, Math.max(600, window.innerHeight - bar('.navbar.fixed-top') - bar('footer.fixed-bottom') - 8));
      f.style.height = h + 'px';
    } catch (e) { /* another origin: keep the CSS height */ }
  }
  f.addEventListener('load', function () {
    fit();
    try { new ResizeObserver(fit).observe(f.contentDocument.body); } catch (e) {}
  });
  window.addEventListener('resize', fit);
})();
</script>
