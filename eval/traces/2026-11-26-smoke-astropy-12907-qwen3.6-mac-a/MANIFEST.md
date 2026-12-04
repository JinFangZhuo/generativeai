# Trace fixture: 2026-11-26-smoke-astropy-12907-qwen3.6-mac-a

- Role: T2-14 Mac smoke run #1 (smoke-v1, "15 min - 1 hour" bucket), used by the replay script to fit token coefficients.
- Source: `eval/runs/smoke-2026-11-26` (Mac arm64 (Docker Desktop), code 18dd007, run bundle 2ef360f; old directory layout at the time (no rep-k, no fp-out)), collected by the control session on 2026-11-28; `raw.jsonl` gzip-compressed, all other files verbatim
- Instance: `astropy__astropy-12907`; result: failure_type `none`, grade `resolved`, grading architecture `arm64`
- Model: {'provider': 'qwen-api', 'id': 'qwen3.6-35b-a3b'}; engine: {'name': 'pi', 'version': '1.5.1'}
- 18 model requests, first 2026-11-26T12:33:47.548Z, last 2026-11-26T12:34:49.657Z (UTC); usage input 194,578, output 6,439 (reasoning 2,384), cacheRead 0
- Cost (at 1.8 / 10.8 yuan per million, list price, no caching): 0.4198 yuan
- config_hash `b6b48eb970e315fe7386e74edd8e41487fdefd04049fc1ad7bf40d0e95894463`; taskset_sha256 `7462bbd305be13ca354baaf65ab65bb95c9431ca7f0a6991155413ebc4336ecd`
- Re-running the analysis: `python3 scripts/context-replay.py <attempt dir> --out <dir>`; `PYTHONPATH=eval eval/.venv/bin/python scripts/run-anatomy.py <attempt dir> --out <dir>`

## Files and sha256

| File | Bytes | sha256 | Notes |
|---|---|---|---|
| `astropy__astropy-12907/1/events.jsonl` | 114,553 | `b0fac352f44f974c6a050e821c4e3181e49f3328e61a9cc7406c511c44568155` |  |
| `astropy__astropy-12907/1/grade/1/grade.log` | 306,651 | `a760a143de8ede445032022d989b67a20560bc440800034019a3fc9dc8ea1f33` |  |
| `astropy__astropy-12907/1/grade/1/report.json` | 1,845 | `a2847d31d494a34531b2adfd8617cfde91a8ddf102cd21cd14cf36201b78cd72` |  |
| `astropy__astropy-12907/1/models.json` | 420 | `9f31f1ef8fb887d07cfba3f6c85b4eb1c418932ff397f33333d8aedd1e400622` |  |
| `astropy__astropy-12907/1/patch.diff` | 504 | `0172ca0d430e58fc42e46d478f879e667a9a6e262295d7b49aea68cbc53d5986` |  |
| `astropy__astropy-12907/1/raw.jsonl.gz` | 112,548 | `1c18b49a9b396208f686e8310b0baa6767ea18e64efe9db9d021e1a8b33ea974` | 7,242,968 bytes uncompressed, sha256 ca5d0411e10d7db7a25f7d810484b119e6e2df4726f6f7b3f85c01827112f197 |
| `astropy__astropy-12907/1/record.json` | 1,020 | `7e5528d9a7fbf005d78a163445e33bab45689b79c3207a482277ae0c1b235beb` |  |
| `proxy.jsonl` | 5,292 | `eef85f0f9183008aea4e26eb2afb4d30899d80311898e2ba4302703604b03a42` |  |
| `summary.json` | 1,276 | `0573114d36325af811aac47aacd9632214e28d1f0c3b1a71b625ccaa3322e500` |  |
| `summary.md` | 1,108 | `95ec9c114f051377deaf8870d3f6e3f54af1443bc6a6f6f405d9caedc71c54e2` |  |
