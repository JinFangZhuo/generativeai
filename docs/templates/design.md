# Design (design)

> Responsibility: how to organize the system to satisfy the requirements in proposal.md. Do not describe work items or progress.

## 1. Architecture overview

A diagram of the layers and module relationships, with the responsibility of each layer.

## 2. Module responsibilities

| Module | Responsibility | Not responsible for | Corresponding requirement |
|---|---|---|---|

## 3. Key flows

Describe in the form "trigger -> steps -> result", including exceptions and recovery paths.

## 4. Data model

Core data structures and their lifecycles. Field-level definitions go in contracts/; only reference them here.

## 5. Non-functional design

Security and permissions, observability, performance, cost, concurrency, reliability. For each item, state which requirement or constraint it corresponds to.

## 6. Related contracts and decisions

- Contracts: `contracts/xxx.md`
- Decisions: `decisions/NNN-xxx.md`

## 7. Left to the implementer

Choices that affect only how the code is written, not behavior.
