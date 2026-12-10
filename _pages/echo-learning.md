---
layout: wide
title: echo learning
permalink: /echo-learning/
description: A Hamiltonian network that learns by running backward, live in your browser.
nav: true
---

<p class="echo-lede">Inference from 0 to <i>T</i>, a momentum flip <i>v</i> → −<i>v</i>, then the echo from <i>T</i> to 2<i>T</i> with the inputs replayed backward and a small nudge on the output toward its target. Each synapse reads its gradient from its own trace. From <a href="https://openreview.net/forum?id=3ew4yPTGyN"><i>Echo learning enables biologically plausible temporal credit assignment</i></a> (Dauphin &amp; Pourcel, NeurIPS 2026).</p>

<div class="echo-frame">
  <iframe id="echo-live" src="{{ '/echo/live/index.html' | relative_url }}" title="Hamiltonian echo learning, live: inference, momentum flip, nudged echo and the synaptic trace"></iframe>
</div>
<p class="echo-links"><a href="{{ '/echo/live/index.html' | relative_url }}" target="_blank" rel="noopener">Open full screen</a> · Space plays and pauses, the arrow keys step.</p>

<style>
.echo-lede { max-width: 80ch; }
.echo-frame { border-radius: 16px; overflow: hidden; background: #EAE6F3; margin: 12px 0 8px; }
/* wide screens: the animation fills a fixed-height box, as on its own page */
#echo-live { display: block; width: 100%; height: clamp(860px, calc(100vh - 140px), 1000px); border: 0; }
.echo-links { font-size: 0.95em; }
</style>

<script>
/* Narrow screens (1000 px or less): the animation stacks its panels, so the frame takes their full height. */
(function () {
  var f = document.getElementById('echo-live');
  function fit() {
    if (f.clientWidth > 1000) { f.style.height = ''; return; }
    try {
      var d = f.contentDocument;
      if (d && d.documentElement) f.style.height = d.documentElement.scrollHeight + 'px';
    } catch (e) { /* another origin: keep the CSS height */ }
  }
  f.addEventListener('load', function () {
    fit();
    try { new ResizeObserver(fit).observe(f.contentDocument.body); } catch (e) {}
  });
  window.addEventListener('resize', fit);
})();
</script>
