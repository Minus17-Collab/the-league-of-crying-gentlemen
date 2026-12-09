# Design review checklist (static site, Victorian burgundy/gold theme)

Run on the live site (https://thecryinggents.org) or on `out/` from a local build. Check each item at 1280px and at 375×812.

Measure with JS in the browser:
```js
({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth,
   h1: document.querySelectorAll('h1').length,
   imgsNoAlt: [...document.images].filter(i => !i.alt).length,
   footer: document.querySelector('footer')?.innerText })
```

| Check | Pass when |
|---|---|
| Nav reachability | Every destination is reachable within 1 tap at 375px |
| Horizontal overflow | `sw <= cw` on every route. Wide tables scroll inside their own container |
| Console and network | No errors, no 404 assets (manager photos are a known risk) |
| Headings | Exactly one `h1`, with a logical h2/h3 order |
| Images | Every image has alt text. Decorative images use `alt=""` |
| Contrast | Small gold text on charcoal ≥ 4.5:1 |
| Touch targets | ≥ 44px |
| Live-week honesty | An in-progress week shows "Live" or "In progress", never "Tie" or a 0-0 result |
| Freshness | The footer shows the sync date (and the week, once added) |
| Voice | The league's self-deprecating copy is relocated, not sanitized (owner decision) |
| Theme | Keep the burgundy/gold/charcoal palette and the Cinzel/Playfair/Lora fonts (owner decision) |

Before any visual change: write acceptance criteria and, ideally, a mock. The laurel wreath took 5 attempts and was reverted because it had none.
