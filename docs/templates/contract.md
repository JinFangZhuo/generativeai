# Contract: <name>

> Responsibility: interfaces between modules, input/output structures, behavioral conventions, and error and state semantics. Do not describe internal implementation.

- **Provider**:
- **Callers**:
- **Related design**: design.md section ?

## 1. Interface

Name, parameters (type, required or not, value range), return value. May be expressed as JSON Schema or Python type signatures.

## 2. Behavioral conventions

Behavior in the normal case, ordering requirements, idempotency, timeouts.

## 3. Error and state semantics

| Situation | What is returned or thrown | How the caller should handle it |
|---|---|---|

## 4. Examples

A set of normal inputs and outputs, and a set of erroneous inputs and outputs.

## 5. Change log

| Date | Change | Related decision | Affected callers |
|---|---|---|---|
