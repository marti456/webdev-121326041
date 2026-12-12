# Usage

One row per agent session. In Gemini CLI, type `/stats` before you quit and copy the input and output tokens. Copilot shows credits instead of tokens: write those in the credits column. The free tier charges nothing, so record what the session **would cost at the provider's published list price**, and note once below the table which price list you used. Leave the cost empty for rows that only show credits.

| Date | Tool | Input tokens | Output tokens | Credits (if no tokens) | List-price cost |
|---|---|---|---|---|---|
| 2026-10-14 | Copilot | N/A | N/A | unavailable | |
| 2026-10-14 | Copilot | N/A | N/A | unavailable | |
| 2026-10-28 | Copilot | N/A | N/A | unavailable | |
| 2026-12-11 | Copilot | N/A | N/A | unavailable | |
| 2026-12-12 | Claude Code | N/A | N/A | unavailable | |
| 2026-12-13 | Gemini CLI (9 runs of the description experiment) | 90,915 | 5,255 | | $0.031 |

Credit statistics were not available in these sessions, so the cost is left blank rather than estimated.

The Gemini CLI row is the sum of nine headless runs (`gemini -o json`), with tokens from the `stats` field of each result, not from `/stats` in an interactive session. Output includes thinking tokens. It is priced at the `gemini-3.1-flash-lite` list price of $0.25 per million input and $1.50 per million output tokens (aistudio.google.com/docs/pricing, read on 2026-12-12); the CLI named a different model (`gemini-3.5-flash-lite`) in the first run, so the cost is an estimate. The Claude Code and Copilot rows have no token counts because the client did not show them.
