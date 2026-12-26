"""Packs the site into one HTML file: python3 tools/single.py out.html"""
import json, re, sys
rd = lambda p: open(p, encoding="utf-8").read()
worklet = ["product/slots.js", "product/stages.js", "engine/engine-worklet.js"]
safe = lambda s: s.replace("</script", "<\\/script")
h = rd("index.html")
h = re.sub(r'<link rel="stylesheet" href="ui/style.css[^>]*>', lambda m: "<style>" + rd("ui/style.css") + "</style>", h)
h = re.sub(r'<script src="product/slots.js[^>]*></script>', lambda m: "<script>window.WS_WORKLET_TEXT = " +
           safe(json.dumps("\n".join(rd(f) for f in worklet))) + ";</script>\n" +
           "\n".join("<script>" + safe(rd(f)) + "</script>" for f in worklet), h)
h = re.sub(r'<script src="(ui/[a-z]+\.js)[^>]*></script>', lambda m: "<script>" + safe(rd(m.group(1))) + "</script>", h)
# A hosted preview cannot use the mic.
h = re.sub(r'\s*<button data-src="mic">mic</button>', "", h)
h = h.replace("</title>", '</title>\n<meta name="claude:search" content="Wave Science, a playable effects panel with four blue pills: delay, chorus, phaser and reverb. Press play, then drag the pucks to shape a built-in loop or an audio file. Lab apparatus icons, preset buttons and six sliders. A web audio multi effect, or send bus plugin prototype.">', 1)
open(sys.argv[1], "w", encoding="utf-8").write(h)
