# Trace fixture: 2026-11-27-smoke-astropy-12907-qwen3.6-x86

- Role: T2-15 x86 smoke run (acceptance 9), used for replay-script fitting.
- Source: `eval/runs/smoke-x86-2026-11-27` (Hong Kong x86 server, code 46a383c (before the mount-subdirectory fix, raw.jsonl is in the attempt directory)), collected by the control session on 2026-11-28; `raw.jsonl` gzip-compressed, all other files verbatim
- Instance: `astropy__astropy-12907`; result: failure_type `none`, grade `resolved`, grading architecture `amd64`
- Model: {'provider': 'qwen-api', 'id': 'qwen3.6-35b-a3b'}; engine: {'name': 'pi', 'version': '1.5.1'}
- 29 model requests, first 2026-11-27T15:05:18.743Z, last 2026-11-27T15:06:34.999Z (UTC); usage input 392,538, output 6,169 (reasoning 1,620), cacheRead 0
- Cost (at 1.8 / 10.8 yuan per million, list price, no caching): 0.7732 yuan
- config_hash `b20c5698d622136a0f2a92a1e6f842b07fda44e6e78a2c010144dadf31a7e94e`; taskset_sha256 `7462bbd305be13ca354baaf65ab65bb95c9431ca7f0a6991155413ebc4336ecd`
- Re-running the analysis: `python3 scripts/context-replay.py <attempt dir> --out <dir>`; `PYTHONPATH=eval eval/.venv/bin/python scripts/run-anatomy.py <attempt dir> --out <dir>`

## Files and sha256

| File | Bytes | sha256 | Notes |
|---|---|---|---|
| `proxy.jsonl` | 8,526 | `7c9e9434bb77586e40d8ca255f93903b3583089e2fe11af8b5a6a101e217be3f` |  |
| `rep-1/astropy__astropy-12907/1/events.jsonl` | 142,530 | `e302881325f5637cfc50cb6223b111c92393056530873d67e08a426af7858753` |  |
| `rep-1/astropy__astropy-12907/1/grade/1/grade.log` | 755,391 | `4aa72d10473efe0f831523ce811450c70c9ca0810a15cd7d3d0eb33e72fef889` |  |
| `rep-1/astropy__astropy-12907/1/grade/1/report.json` | 1,845 | `a2847d31d494a34531b2adfd8617cfde91a8ddf102cd21cd14cf36201b78cd72` |  |
| `rep-1/astropy__astropy-12907/1/models.json` | 420 | `9f31f1ef8fb887d07cfba3f6c85b4eb1c418932ff397f33333d8aedd1e400622` |  |
| `rep-1/astropy__astropy-12907/1/patch.diff` | 504 | `7f233cc776d064f8e1d7d39bf0a846434e59d14cc07ac33aab803b7b758ee755` |  |
| `rep-1/astropy__astropy-12907/1/raw.jsonl.gz` | 105,851 | `831202600c3af47374d45a90df7d1f8a953adba8f6225281b39830be08075bb0` | 5,268,778 bytes uncompressed, sha256 4adcc0fe45278ac0392a720ca262c9a166f5f63bf612736c5823ebec31fe0179 |
| `rep-1/astropy__astropy-12907/1/record.json` | 1,022 | `f3d1b855afc0e6f15d9463b8c62604f31e7d7d51b940510aae36ed0a6c75588b` |  |
| `rep-1/astropy__astropy-12907/done.json` | 1,092 | `9de1cb74726b1bdd0f98790b4a8e4dd439df617da8ea5f158e43e4ac7fdfe5aa` |  |
| `run.json` | 270 | `b06634a324cda6327b73e29796acf2127c97e9e9601606311c86a35f060008b9` |  |
| `summary.json` | 1,358 | `bfbbac318959cb7b20f4994ed1326e40d3d64e793547722f63c139e8cc653157` |  |
| `summary.md` | 1,234 | `50cced44b59ed6fafae5cf3f78387a4bde7014174b0786d8de7825974de31eac` |  |
