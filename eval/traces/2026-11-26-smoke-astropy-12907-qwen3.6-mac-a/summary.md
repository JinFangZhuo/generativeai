# Evaluation summary: smoke-v1

- Status: **complete**
- Success rate: 100.0% (resolved 1 / denominator 1; 1 instance in total, 0 unmeasurable, 0.0%)
- Model: qwen3.6-35b-a3b; config hash: `b6b48eb970e315fe7386e74edd8e41487fdefd04049fc1ad7bf40d0e95894463`; taskset sha256: `7462bbd305be13ca354baaf65ab65bb95c9431ca7f0a6991155413ebc4336ecd`; platform: linux-arm64

| Per run (within denominator) | mean / median |
|---|---|
| token | 201017.0 / 201017.0 |
| Turns (model requests) | 18.0 / 18.0 |
| Wall time (s) | 65.6 / 65.6 |

Per-run token = input + cacheRead + output (reasoning is already included in output).

## Outcome counts

- resolved: 1

## Cost

- Actual: 0.4198 yuan (1 attempt, including retries); estimated: 3.02 yuan (assumption source: uncalibrated conservative estimate (about 40 requests, 37k input tokens on average); to be calibrated at p90 after the T2-14 smoke run)
- Basis: input+cacheRead+cacheWrite at the input price, output at the output price (reasoning is already included in output, not counted twice); no cache discount

## Unmeasurable (excluded from the denominator)

None
