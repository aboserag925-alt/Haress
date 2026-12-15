<p align="center"><img src="./assets/banner.svg" alt="aeo resources 2026" width="100%"></p>

![links](https://img.shields.io/badge/links-curated-blue) ![year](https://img.shields.io/badge/year-2026-black) ![topic](https://img.shields.io/badge/topic-aeo%20%2F%20geo-green) [![openaeo](https://img.shields.io/badge/audit%20with-openaeo-orange)](https://github.com/wespreadjam/openaeo)

# aeo resources 2026

aeo (answer engine optimization), also called geo (generative engine optimization), is seo for ai answers: chatgpt, perplexity, claude, gemini, google ai overviews.

the question changed from "do i rank" to "does the model cite me."

<img src="./assets/stack.svg" alt="seo: rank on a page. aeo: get cited in the answer." width="100%">

## contents

- [start with a video](#start-with-a-video)
- [how an answer gets built](#how-an-answer-gets-built)
- [the loop](#the-loop)
- [tactics](#tactics)
- [why it matters](#why-it-matters)
- [pick a reading path](#pick-a-reading-path)
- [files](#files)
- [faq](#faq)

## start with a video

[![the ultimate guide to aeo: how to get chatgpt to recommend your product, ethan smith (graphite) on lenny's podcast](https://img.youtube.com/vi/iT7kq-R3Gjc/hqdefault.jpg)](https://www.youtube.com/watch?v=iT7kq-R3Gjc)

**the ultimate guide to aeo: how to get chatgpt to recommend your product.** ethan smith (graphite) on lenny's podcast.

more to watch:

| | | |
|---|---|---|
| [![ahrefs: what is aeo?](https://img.youtube.com/vi/MLKgbeDeCxU/mqdefault.jpg)](https://www.youtube.com/watch?v=MLKgbeDeCxU)<br>ahrefs aeo course: what is aeo? | [![complete ai seo course for beginners](https://img.youtube.com/vi/uza9GX0E2mw/mqdefault.jpg)](https://www.youtube.com/watch?v=uza9GX0E2mw)<br>complete ai seo course for beginners (ahrefs, 86 min) | [![hubspot academy: aeo](https://img.youtube.com/vi/KdSXVkS1tvs/mqdefault.jpg)](https://www.youtube.com/watch?v=KdSXVkS1tvs)<br>how to show up in chatgpt and perplexity (hubspot academy) |

full list in [aeo.md](./aeo.md#videos).

## how an answer gets built

a generative engine takes a question, pulls in sources, writes one answer, and credits some of them. getting into that credited set is the whole game. the geo paper frames it the same way: engines gather information from multiple sources and summarize it with an llm ([arxiv 2311.09735](https://arxiv.org/abs/2311.09735)).

<img src="./assets/answer.svg" alt="how an answer gets built: buyer asks, engine retrieves from the web, summarizes, returns one answer with citations" width="100%">

## the loop

<img src="./assets/loop.svg" alt="the loop: pick prompts, run, see who is cited, fix gaps, rerun" width="100%">

keep the prompt list fixed so you can compare runs. [openaeo](https://github.com/wespreadjam/openaeo) is an open-source claude skill that runs aeo audits.

## tactics

<img src="./assets/tactics.svg" alt="tactics tested in the geo paper: add statistics, cite sources, add quotations" width="100%">

- the princeton paper tests methods like these on geo-bench and reports visibility gains of up to 40%. [arxiv 2311.09735](https://arxiv.org/abs/2311.09735)
- for crawler access, read the official docs: [google ai features](https://developers.google.com/search/docs/fundamentals/ai-optimization-guide), [openai crawlers](https://developers.openai.com/api/docs/bots), [perplexity crawlers](https://docs.perplexity.ai/docs/resources/perplexity-crawlers).
- [llms.txt](https://llmstxt.org/) is a proposed convention: a markdown file at your site root that describes the site for llms.

<img src="./assets/mindmap.svg" alt="aeo map: learn, do, check" width="100%">

## why it matters

- google searches ended with no click 68% of the time in the us in jan to apr 2026, up from 60% in 2024. [sparktoro via search engine land](https://searchengineland.com/google-zero-click-searches-2026-study-479717)

<img src="./assets/zero-click.svg" alt="US google searches with no click: 68% in jan to apr 2026, up from 60% in 2024" width="100%">

## pick a reading path

<img src="./assets/paths.svg" alt="reading paths: 10 minutes, 1 hour, deep dive" width="100%">

## files

| file | what is in it |
|---|---|
| [aeo.md](./aeo.md) | aeo links, videos, official docs, research |
| [what-is-geo.md](./what-is-geo.md) | the short definition |
| [geo-for-devtool-founders.md](./geo-for-devtool-founders.md) | geo for developer tools |
| [geo-vs-seo.md](./geo-vs-seo.md) | how the two differ |
| [how-ai-engines-cite.md](./how-ai-engines-cite.md) | how each engine picks sources |
| [papers.md](./papers.md) | research papers |
| [practical.md](./practical.md) | things to do |
| [articles.md](./articles.md) | articles |
| [tools.md](./tools.md) | tracking tools |
| [glossary.md](./glossary.md) | terms |

## faq

**is aeo the same as geo?** the terms are used for the same idea. the paper that coined "generative engine optimization" is [arxiv 2311.09735](https://arxiv.org/abs/2311.09735). [glossary.md](./glossary.md) lists the other names.

**do i still need seo?** [geo-vs-seo.md](./geo-vs-seo.md) covers where they overlap and where they split.

**how do i measure progress?** run the same prompts on a schedule and track who is named and which sources are cited. see [tools.md](./tools.md).

## contribute

found a dead link or a claim that no longer matches its source? open an issue or a pull request.
