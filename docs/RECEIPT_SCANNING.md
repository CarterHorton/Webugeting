# Receipt scanning: research notes for v2

Status: **not planned for v1** (decided 2026-12-14, see `docs/BUDGET_CHALLENGE.md` §10). This note saves redoing the research. Facts were checked on 2026-12-14; re-check anything marked *verify* before building.

## Goal

Take a photo of a receipt and pre-fill a spending entry: **total**, **store name** (for the note) and **date**. The user always confirms and can edit before saving. A category guess from the store name would be a bonus.

## Option 1 (preferred): Tesseract.js in the browser

- **What it is:** a JavaScript OCR library that wraps a WebAssembly build of the Tesseract engine and runs in the browser and Node.js.
- **License:** Apache-2.0 (package metadata and README), and its engine package `tesseract.js-core` is also Apache-2.0. Compatible with this project.
- **Version:** 6.x is confirmed. A 7.0.0 is mentioned by one mirror; *verify on npm before pinning*.
- **Why it fits:** the photo never leaves the device (fits the privacy model: no receipt images in storage), it costs nothing, and it follows the "offload to the browser" rule in CLAUDE.md.
- **Catch:** it only reads text. It doesn't understand receipts, so we write the parsing:
  - **Total:** prefer a line containing TOTAL / AMOUNT DUE / BALANCE (not SUBTOTAL / TAX), then fall back to the largest currency amount, which is a common heuristic.
  - **Date:** match common US date formats. Reject dates in the future or outside the entry date rules.
  - **Store:** the first non-empty line or two, usually.
- **Expected quality:** fine on clean printed receipts, poor on crumpled, faded or thermal-paper photos. That's why confirmation is required.
- **Costs to check when building:** download size of the WASM core plus English language data (lazy-load it only when the camera button is used), and time to recognize text on a mid-range phone.
- **Rules to keep:** parse the OCR text with pure functions in `shared/` (testable with captured receipt text fixtures). The Worker re-validates the saved entry as usual; it never sees the image.

## Option 2: vision AI on Cloudflare Workers AI

- **Free allocation:** 10,000 Neurons per day per account, reset at 00:00 UTC. Past that, calls fail on the free plan. Paid usage is $0.011 per 1,000 Neurons and needs Workers Paid ($5/month).
- How many receipts fit in 10,000 Neurons depends on the model. Neuron costs differ a lot between models. *Verify against the pricing page and pick a vision model from the current catalog.*
- **Pros:** far more accurate; can also guess category and read messy receipts.
- **Cons:** the photo goes to the server (a privacy step back that needs disclosure), there's a shared daily cap across all users, and it'd need a per-user rate limit. Never store the image.

## Open-source receipt parsers looked at (none adopted)

- **open-receipt-extractor** (Python, EasyOCR): closest match (merchant, date, total → JSON), but version 0.1.0 and Python only.
- **receipt-parser-core** (Python, Tesseract): older; needs ImageMagick; supermarket-focused.
- **simple-receipt-json-parser**: rule-based example (largest amount = total); regexes default to UK formats. Useful only as a reference for heuristics.

No mature JavaScript receipt parser was found, so with Option 1 we write the parsing rules ourselves.

## Recommendation

Start with **Option 1** (Tesseract.js plus our own parsing rules in `shared/`, user confirms). Consider Option 2 later as an opt-in "better scan" only if accuracy proves to be the main complaint, with a clear notice that the photo is sent for processing.

## Sources

- Tesseract.js README (v6.0.1): https://unpkg.com/tesseract.js@6.0.1/README.md
- Tesseract.js package.json (v5.1.1): https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/package.json
- tesseract.js-core on npm: https://npmjs.com/package/tesseract.js-core
- Workers AI pricing: https://developers.cloudflare.com/workers-ai/platform/pricing/
- open-receipt-extractor: https://pypi.org/project/open-receipt-extractor/
- receipt-parser-core: https://pypi.org/project/receipt-parser-core
- simple-receipt-json-parser: https://github.com/makspll/simple-receipt-json-parser
